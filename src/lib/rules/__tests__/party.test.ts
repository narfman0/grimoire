// Smoke tests for the rules engine v0 against the actual party.
// Both characters use real content loaded from disk:
//   - SRD 5.2 from this repo's `content-packs/`
//   - Non-SRD (Tortle, Half-Orc legacy, Chronurgy, Zealot) from
//     `../grimoire-packs/` (override with $GRIMOIRE_PACKS_DIR).
//
// These assertions cover the *shape* of derive() — that the engine produces
// reasonable numbers for the two builds. Exact damage formulas and edge-case
// trigger semantics will tighten as the engine matures.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import * as zealot from './fixtures/half-orc-zealot-barbarian';
import * as chronurgy from './fixtures/tortle-chronurgy-wizard';
import * as eldritch from './fixtures/goliath-eldritch-knight-fighter';
import * as ogila from './fixtures/orc-zealot-barbarian';
import {
  actionsByEconomy,
  carryingCapacity,
  featuresAndTraits,
  fmtWeight,
  headerInfo,
  inventoryRows,
  passiveScores,
  spellTable,
  totalCarriedWeight,
  weaponAttackRows
} from '$lib/components/sheet/sheet-model';
import type { CharacterDocument, ContentLookup, ContentRow, Derived } from '../types';

let PACKS: Map<string, ContentRow>;

beforeAll(() => {
  PACKS = loadAllPacks();
});

describe('Half-Orc Zealot Barbarian L3', () => {
  it('composes the basic stat block', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    // Level + prof bonus
    expect(d.stats.totalLevel).toBe(3);
    expect(d.stats.proficiencyBonus).toBe(2);

    // Abilities after Half-Orc ASIs (+2 STR, +1 CON)
    expect(d.stats.abilities.str.score).toBe(17);
    expect(d.stats.abilities.str.mod).toBe(3);
    expect(d.stats.abilities.con.score).toBe(14);
    expect(d.stats.abilities.con.mod).toBe(2);

    // HP: 12 + 7 + 7 = 26 base + (2 * 3) = 32
    expect(d.stats.hp.max).toBe(32);

    // AC: Unarmored Defense — 10 + DEX (1) + CON (2) = 13
    expect(d.stats.ac).toBe(13);

    // Saves: STR + CON proficient
    expect(d.stats.saves.str.proficient).toBe(true);
    expect(d.stats.saves.con.proficient).toBe(true);
    expect(d.stats.saves.dex.proficient).toBe(false);

    // Skills: chosen athletics/perception + Menacing intimidation
    expect(d.stats.skills.athletics.proficient).toBe(true);
    expect(d.stats.skills.perception.proficient).toBe(true);
    expect(d.stats.skills.intimidation.proficient).toBe(true);
    expect(d.stats.skills.athletics.bonus).toBe(d.stats.abilities.str.mod + d.stats.proficiencyBonus);

    // Senses: Darkvision 60 from Half-Orc
    expect(d.stats.senses.darkvision).toBe(60);

    // No spellcasting
    expect(d.stats.spellSaveDC).toBeNull();
  });

  it('registers active resistances while raging', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    // Rage condition is on the character; resistance modifiers apply
    expect(d.stats.resistances.has('bludgeoning')).toBe(true);
    expect(d.stats.resistances.has('piercing')).toBe(true);
    expect(d.stats.resistances.has('slashing')).toBe(true);
  });

  it('produces a greatsword attack action with the right hit + type', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    const greatsword = d.actions.find((a) => a.sourceContent.slug === 'greatsword');
    expect(greatsword).toBeDefined();
    expect(greatsword!.attackBonus).toBe(d.stats.abilities.str.mod + d.stats.proficiencyBonus); // +5
    expect(greatsword!.attackAbility).toBe('str');
    expect(greatsword!.attackRange).toBe('melee');
    expect(greatsword!.damageRolls?.[0].type).toBe('slashing');
    // Damage formula composition is covered in the "Rage damage + Divine Fury" test
    // below, since this fixture has rage active and divine-fury enabled.
  });

  it('applies Rage damage + Divine Fury to the greatsword while raging', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    const greatsword = d.actions.find((a) => a.sourceContent.slug === 'greatsword');
    expect(greatsword).toBeDefined();
    // Modifier traces should include both Rage and Divine Fury
    const ids = greatsword!.appliedModifiers.map((m) => m.modifierId);
    expect(ids).toContain('rage-melee-damage');
    expect(ids).toContain('divine-fury-bonus');
    // 2d6 + 3 STR + 2 Rage on the greatsword row; Divine Fury is its own
    // row of the picked type: 1d6 + half barbarian level (1).
    expect(greatsword!.damageRolls).toEqual([
      { formula: '2d6+5', type: 'slashing' },
      { formula: '1d6+1', type: 'radiant' }
    ]);
  });

  it('declares the Relentless Endurance trigger', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    const re = d.triggers.find((t) => t.id === 'relentless-endurance');
    expect(re).toBeDefined();
    expect(re!.on).toContain('damage.reduce-to-zero');
    expect(re!.limit).toEqual({ per: 'long-rest', uses: 1 });
  });

  it('exposes rage as an availableActivation and Relentless Endurance as a resource', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    // Rage migrated from Resources to the activation primitive (commit b554e6f).
    // Uses still scale by barbarian level via the perClass-table: L3 → 3 / long rest.
    const rage = d.availableActivations.find((a) => a.id === 'rage');
    expect(rage).toBeDefined();
    expect(rage!.usesMax).toBe(3);
    expect(rage!.refreshOn).toBe('long-rest');
    expect(rage!.condition).toBe('rage');
    expect(rage!.cost).toBe('bonus');

    // Confirm rage is NO LONGER a resource — Resources panel doesn't double-count.
    const rageResource = d.resources.find((r) => r.id.endsWith('/enter-rage'));
    expect(rageResource).toBeUndefined();

    // Triggers with `limit` still surface as resources.
    const re = d.resources.find((r) => r.id.includes('relentless-endurance'));
    expect(re).toBeDefined();
    expect(re!.max).toBe(1);
    expect(re!.per).toBe('long-rest');
  });
});

describe('Zealot Barbarian — Divine Fury + Warrior of the Gods feature authoring', () => {
  it('divine-fury action-modifier appears in greatsword appliedModifiers while raging', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    // Character fixture has rage active (conditions: ['rage']) and
    // divine-fury-bonus in modifierToggles: { 'divine-fury-bonus': true }.
    const greatsword = d.actions.find((a) => a.sourceContent.slug === 'greatsword');
    expect(greatsword).toBeDefined();
    expect(greatsword!.type).toBe('attack');
    expect(greatsword!.attackRange).toBe('melee');

    const modIds = greatsword!.appliedModifiers.map((m) => m.modifierId);
    // divine-fury-bonus action-modifier from the zealot feature fires because
    // appliesWhen.condition='rage' is satisfied and the attack is melee.
    expect(modIds).toContain('divine-fury-bonus');
  });

  it('divine-fury produces an extra damage.dice roll on the greatsword action', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);

    const greatsword = d.actions.find((a) => a.sourceContent.slug === 'greatsword');
    expect(greatsword).toBeDefined();
    // The greatsword should have at least the base damage roll.
    // The damage.dice effect from divine-fury appends an extra roll.
    expect(greatsword!.damageRolls).toBeDefined();
    expect(greatsword!.damageRolls!.length).toBeGreaterThanOrEqual(1);
    // The greatsword base damage roll is slashing; divine-fury appends radiant.
    const slashing = greatsword!.damageRolls!.find((r) => r.type === 'slashing');
    expect(slashing).toBeDefined();
  });

  it('warrior-of-the-gods is the 2024 d12 healing pool: 4 dice at L3, bonus action, long rest', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);
    expect(d.resources.find((r) => r.id === 'feature/warrior-of-the-gods/warrior-of-the-gods')).toMatchObject({
      max: 4,
      per: 'long-rest'
    });
    const heal = d.actions.find((a) => a.id === 'feature/warrior-of-the-gods/warrior-of-the-gods');
    expect(heal).toMatchObject({ cost: 'bonus', damageRolls: [{ formula: '1d12', type: 'healing' }] });
    expect(d.validations.filter((v) => v.severity === 'error')).toHaveLength(0);
  });
});

describe("Ray'Quasar — Tortle Chronurgy Magic Wizard 11", () => {
  it('composes the basic stat block', () => {
    const lookup = chronurgy.makeLookup(PACKS);
    const d = derive(chronurgy.CHARACTER, lookup);

    expect(d.stats.totalLevel).toBe(11);
    expect(d.stats.proficiencyBonus).toBe(4);

    // MotM tortle: no species ASI — sheet values are the raw scores.
    expect(d.stats.abilities.str.score).toBe(6);
    expect(d.stats.abilities.wis.score).toBe(10);
    // Skill Expert feat ASI: INT+1 (raw 19 → 20)
    expect(d.stats.abilities.int.score).toBe(20);
    expect(d.stats.abilities.int.mod).toBe(5);
    // Amulet of Health: CON OVERRIDE 19
    expect(d.stats.abilities.con.score).toBe(19);
    expect(d.stats.abilities.con.mod).toBe(4);

    // HP: sum(hpRolledPerLevel) 46 + CON mod(+4) × 11 = 90
    expect(d.stats.hp.max).toBe(90);

    // AC: Tortle natural armor OVERRIDE 17 (DEX not added)
    expect(d.stats.ac).toBe(17);
    // Initiative: DEX +1 + Temporal Awareness (INT +5)
    expect(d.stats.initiative).toBe(6);

    // Saves: Wizard is proficient in INT + WIS
    expect(d.stats.saves.int.proficient).toBe(true);
    expect(d.stats.saves.wis.proficient).toBe(true);
    expect(d.stats.saves.int.bonus).toBe(9);

    // Skills (PDF: Arcana E +13, Acrobatics P +5, Survival P +4 from
    // Nature's Intuition, Stealth P +5).
    expect(d.stats.skills.arcana.expertise).toBe(true);
    expect(d.stats.skills.arcana.bonus).toBe(13);
    expect(d.stats.skills.acrobatics.proficient).toBe(true);
    expect(d.stats.skills.acrobatics.bonus).toBe(5);
    expect(d.stats.skills.survival.proficient).toBe(true);
    expect(d.stats.skills.survival.bonus).toBe(4);
    expect(d.stats.skills.stealth.bonus).toBe(5);
    expect(d.stats.skills.investigation.bonus).toBe(9);
    expect(d.stats.passivePerception).toBe(10);

    expect(d.stats.speeds.walk).toBe(30);

    // Proficiencies & Training: SRD 5.2 wizard under 2014 rules = the 2014 short list; Common
    // from the species row plus the three chosen languages.
    expect(d.stats.weaponProficiencies).toEqual(['dagger', 'dart', 'light-crossbow', 'quarterstaff', 'sling']);
    expect(d.stats.languages).toEqual(['common', 'draconic', 'dwarvish', 'elvish']);

    // Spellcasting
    expect(d.stats.spellcastingAbility).toBe('int');
    expect(d.stats.spellSaveDC).toBe(17);
    expect(d.stats.spellAttackBonus).toBe(9);
    // Wizard 11 slot table: 4 / 3 / 3 / 3 / 2 / 1
    expect(d.stats.spellSlots[1].max).toBe(4);
    expect(d.stats.spellSlots[2].max).toBe(3);
    expect(d.stats.spellSlots[3].max).toBe(3);
    expect(d.stats.spellSlots[4].max).toBe(3);
    expect(d.stats.spellSlots[5].max).toBe(2);
    expect(d.stats.spellSlots[6].max).toBe(1);
  });

  it('attacks: equipped quarterstaff and claws at +2 / 1d6-2, no unequipped dagger', () => {
    const d = derive(chronurgy.CHARACTER, chronurgy.makeLookup(PACKS));
    const staff = d.actions.find((a) => a.sourceContent.slug === 'quarterstaff');
    expect(staff?.attackBonus).toBe(2);
    expect(staff?.damageRolls?.[0]).toEqual({ formula: '1d6-2', type: 'bludgeoning' });
    const claws = d.actions.find((a) => a.sourceContent.slug === 'claws-tortle');
    expect(claws?.attackBonus).toBe(2);
    expect(claws?.damageRolls?.[0]).toEqual({ formula: '1d6-2', type: 'slashing' });
    expect(d.actions.find((a) => a.sourceContent.slug === 'dagger')).toBeUndefined();
  });

  it('produces Fire Bolt with the spell attack bonus at 3d10', () => {
    const d = derive(chronurgy.CHARACTER, chronurgy.makeLookup(PACKS));
    const fb = d.actions.find((a) => a.sourceContent.slug === 'fire-bolt');
    expect(fb!.attackBonus).toBe(9);
    // Cantrip scaling at character level 11, no INT mod on spell damage.
    expect(fb!.damageRolls).toEqual([{ formula: '3d10', type: 'fire' }]);
  });

  it('surfaces the Chronurgy and Metamagic Adept pools', () => {
    const d = derive(chronurgy.CHARACTER, chronurgy.makeLookup(PACKS));
    const cs = d.triggers.find((t) => t.id === 'chronal-shift');
    expect(cs!.limit).toEqual({ per: 'long-rest', uses: 2 });
    const byId = new Map(d.resources.map((r) => [r.id, r]));
    expect(byId.get('feature/momentary-stasis/momentary-stasis')).toMatchObject({ max: 5, per: 'long-rest' });
    expect(byId.get('feature/arcane-abeyance/arcane-abeyance')).toMatchObject({ max: 1, per: 'short-rest' });
    expect(byId.get('feat/metamagic-adept/resource/sorcery-points')).toMatchObject({ max: 2, per: 'long-rest' });
    // Metamagic Adept picks recorded as feature picks → the two options.
    expect(d.toggles.filter((t) => t.sourceContent.slug === 'metamagic-adept').map((t) => t.id).sort()).toEqual([
      'metamagic-adept-extended',
      'metamagic-adept-twinned'
    ]);
    const shell = d.availableActivations.find((a) => a.id === 'shell-defense');
    expect(shell).toMatchObject({ cost: 'action', endCost: 'bonus', startLabel: 'Withdraw', endLabel: 'Emerge' });
  });

  it('prepares all 34 spells; the over-limit warning is a warning, not an error', () => {
    const d = derive(chronurgy.CHARACTER, chronurgy.makeLookup(PACKS));
    expect(chronurgy.CHARACTER.spells.prepared).toHaveLength(34);
    expect(d.validations.find((v) => v.code === 'prepared-spells-over-limit')?.severity).toBe('warning');
    expect(d.validations.filter((v) => v.severity === 'error')).toEqual([]);
  });
});

// Dratheous's D&D Beyond export (Fighter 12) is the oracle: every number
// below is the PDF's, page and field noted. Resolution is production's —
// SRD rows win over same-slug pack rows (loadAllPacks({ srdWins: true })).
describe('Dratheous — Goliath Eldritch Knight Fighter 12 (D&D Beyond PDF parity)', () => {
  let lookup: ContentLookup;
  let d: Derived;
  beforeAll(() => {
    lookup = eldritch.makeLookup(loadAllPacks({ srdWins: true }));
    d = derive(eldritch.CHARACTER, lookup);
  });

  it('header, abilities, saves', () => {
    const h = headerInfo(eldritch.CHARACTER, lookup);
    expect(h.classLevel).toBe('Fighter 12'); // PDF p1 CLASS & LEVEL
    expect(h.classes[0].subclassName).toBe('Eldritch Knight');
    expect(h.species).toBe('Goliath'); // PDF p1 SPECIES
    expect(h.background).toBe('Custom Background'); // PDF p1 BACKGROUND
    expect(h.experience).toBe('(Milestone)'); // PDF p1 EXPERIENCE POINTS

    const ab = d.stats.abilities;
    expect([ab.str.score, ab.str.mod]).toEqual([20, 5]); // PDF p1 STR 20 / +5
    expect([ab.dex.score, ab.dex.mod]).toEqual([16, 3]); // PDF p1 DEX 16 / +3
    expect([ab.con.score, ab.con.mod]).toEqual([18, 4]); // PDF p1 CON 18 / +4
    expect([ab.int.score, ab.int.mod]).toEqual([19, 4]); // PDF p1 INT 19 / +4
    expect([ab.wis.score, ab.wis.mod]).toEqual([12, 1]); // PDF p1 WIS 12 / +1
    expect([ab.cha.score, ab.cha.mod]).toEqual([10, 0]); // PDF p1 CHA 10 / +0

    const sv = d.stats.saves;
    expect([sv.str.bonus, sv.str.proficient]).toEqual([9, true]); // PDF p1 ST Strength +9 •
    expect([sv.dex.bonus, sv.dex.proficient]).toEqual([3, false]); // PDF p1 ST Dexterity +3
    expect([sv.con.bonus, sv.con.proficient]).toEqual([8, true]); // PDF p1 ST Constitution +8 •
    expect([sv.int.bonus, sv.int.proficient]).toEqual([4, false]); // PDF p1 ST Intelligence +4
    expect([sv.wis.bonus, sv.wis.proficient]).toEqual([1, false]); // PDF p1 ST Wisdom +1
    expect([sv.cha.bonus, sv.cha.proficient]).toEqual([0, false]); // PDF p1 ST Charisma +0
  });

  it('skills and passives', () => {
    const sk = d.stats.skills;
    const row = (s: string) => [sk[s].bonus, sk[s].proficient, sk[s].expertise];
    expect(row('acrobatics')).toEqual([3, false, false]); // PDF p1 Acrobatics +3
    expect(row('animal-handling')).toEqual([1, false, false]); // PDF p1 Animal Handling +1
    expect(row('arcana')).toEqual([8, true, false]); // PDF p1 Arcana P +8
    expect(row('athletics')).toEqual([9, true, false]); // PDF p1 Athletics P +9
    expect(row('deception')).toEqual([0, false, false]); // PDF p1 Deception +0
    expect(row('history')).toEqual([4, false, false]); // PDF p1 History +4
    expect(row('insight')).toEqual([1, false, false]); // PDF p1 Insight +1
    expect(row('intimidation')).toEqual([0, false, false]); // PDF p1 Intimidation +0
    expect(row('investigation')).toEqual([4, false, false]); // PDF p1 Investigation +4
    expect(row('medicine')).toEqual([1, false, false]); // PDF p1 Medicine +1
    expect(row('nature')).toEqual([4, false, false]); // PDF p1 Nature +4
    expect(row('perception')).toEqual([5, true, false]); // PDF p1 Perception P +5
    expect(row('performance')).toEqual([0, false, false]); // PDF p1 Performance +0
    expect(row('persuasion')).toEqual([0, false, false]); // PDF p1 Persuasion +0
    expect(row('religion')).toEqual([4, false, false]); // PDF p1 Religion +4
    expect(row('sleight-of-hand')).toEqual([3, false, false]); // PDF p1 Sleight of Hand +3
    expect(row('stealth')).toEqual([7, true, false]); // PDF p1 Stealth P +7
    expect(row('survival')).toEqual([1, false, false]); // PDF p1 Survival +1

    expect(passiveScores(d.stats)).toEqual({ perception: 15, insight: 11, investigation: 14 }); // PDF p1 Passive 15 / 11 / 14
  });

  it('combat block: initiative, AC, proficiency, speed, HP, hit dice, inspiration, defenses', () => {
    expect(d.stats.initiative).toBe(3); // PDF p1 Init +3
    expect(d.stats.ac).toBe(20); // PDF p1 AC 20 (Plate 18 + Shield 2)
    expect(d.stats.proficiencyBonus).toBe(4); // PDF p1 ProfBonus +4
    // PDF p1 Speed "45 ft. (Walking)": D&D Beyond counts Goliath Large
    // Form's +10 permanently. Grimoire shows 35 and 45 while it is on.
    expect(d.stats.speeds.walk).toBe(35);
    const large = derive({ ...eldritch.CHARACTER, activations: { 'large-form': { active: true } } }, lookup);
    expect(large.stats.speeds.walk).toBe(45); // PDF p1 Speed 45 ft.
    expect(d.stats.hp.max).toBe(124); // PDF p1 MaxHP 124
    expect(d.stats.hp.current).toBe(124); // PDF p1 Current HP blank → full
    expect(d.stats.hp.temp).toBe(0); // PDF p1 TempHP --
    const hitDie = (lookup({ kind: 'class', slug: 'fighter' })!.data as { hitDie: number }).hitDie;
    expect(`${eldritch.CHARACTER.classes[0].level}d${hitDie}`).toBe('12d10'); // PDF p1 Hit Dice Total 12d10
    expect(eldritch.CHARACTER.heroicInspiration).toBe(false); // PDF p1 Inspiration blank
    expect([...d.stats.resistances, ...d.stats.immunities]).toEqual([]); // PDF p1 Defenses blank
  });

  it('proficiencies & training, languages', () => {
    // PDF p1: Heavy, Light, Medium Armor, Shields / Martial, Simple /
    // Carpenter's, Smith's Tools / Common, Elvish, Giant.
    expect([...d.stats.armorProficiencies].sort()).toEqual(['heavy', 'light', 'medium', 'shield']);
    expect([...d.stats.weaponProficiencies].sort()).toEqual(['martial', 'simple']);
    expect([...d.stats.tools].sort()).toEqual(['carpenters-tools', 'smiths-tools']);
    expect([...d.stats.languages].sort()).toEqual(['common', 'elvish', 'giant']);
  });

  it('weapon attacks & cantrips: to-hit, damage and notes', () => {
    const rows = weaponAttackRows(d, lookup);
    const byName = new Map(rows.map((r) => [r.name, r]));
    expect(byName.get('Colossus')).toMatchObject({
      hit: '+10', // PDF p1 Wpn1 +10
      damage: '1d6+8 Bludgeoning', // PDF p1 Wpn1 1d6+8 Bludgeoning
      notes: '6/6 Charges, Simple, Versatile, Topple, Booming Blade: 2d8 Thunder, 3d8 Thunder' // PDF p1 Wpn Notes 1
    });
    expect(byName.get('Javelin')).toMatchObject({
      hit: '+9', // PDF p1 Wpn2 +9
      damage: '1d6+7 Piercing', // PDF p1 Wpn2 1d6+7 Piercing
      notes: 'Simple, Thrown, Slow, Range (30/120), Booming Blade: 2d8 Thunder, 3d8 Thunder' // PDF p1 Wpn Notes 2
    });
    expect(byName.get('Longbow')).toMatchObject({
      hit: '+7', // PDF p1 Wpn3 +7
      damage: '1d8+3 Piercing', // PDF p1 Wpn3 1d8+3 Piercing
      // PDF p1 Wpn Notes 3 also lists a bare "Range" property word.
      notes: 'Martial, Ammunition, Heavy, Two-Handed, Slow, Range (150/600)'
    });
    // PDF p1 Wpn4 "Shillelagh Using Colossus +1": +10, 1d12+8 Bludgeoning.
    expect(byName.get('Shillelagh Using Colossus')).toMatchObject({
      hit: '+10',
      damage: '1d12+8 Bludgeoning',
      notes: 'D: 1m, V/S/M'
    });
    // Mastery picks: Colossus (a quarterstaff) Topple, Longbow Slow.
    const mastery = (slug: string) => d.actions.find((a) => a.sourceContent.slug === slug)?.weaponMastery;
    expect(mastery('colossus')).toBe('topple'); // PDF p4 Quarterstaff (Topple)
    expect(mastery('longbow')).toBe('slow'); // PDF p4 Longbow (Slow)
    // PDF p1 Actions: Extra Attack ×3 ("attack 3 times").
    expect(d.actions.find((a) => a.sourceContent.slug === 'colossus')?.attackCount).toBe(3);
  });

  it('spellcasting: ability, DC, attack, slots', () => {
    expect(d.stats.spellcastingAbility).toBe('int'); // PDF p6 spellCastingAbility INT
    expect(d.stats.spellSaveDC).toBe(16); // PDF p6 spellSaveDC 16
    expect(d.stats.spellAttackBonus).toBe(8); // PDF p6 spellAtkBonus +8
    expect(d.stats.spellSlots[1].max).toBe(4); // PDF p6 "4 Slots"
    expect(d.stats.spellSlots[2].max).toBe(3); // PDF p6 "3 Slots"
    expect(d.stats.spellSlots[3]?.max ?? 0).toBe(0);
  });

  it('spell list: every PDF row', () => {
    const groups = spellTable(eldritch.CHARACTER, d, lookup);
    const rows = groups.flatMap((g) => g.rows).filter((r) => r.source !== 'Broken Humunculus');
    const cols = (r: (typeof rows)[number]) => [r.name, r.source, r.saveAtk, r.time, r.range, r.components, r.duration];
    // PDF p6 spell rows 0–13: name, source, save/hit, time, range,
    // components, duration. (D&D Beyond labels the feat "Magic Initiate (Druid)".)
    expect(rows.map(cols)).toEqual([
      ['Booming Blade', 'Fighter', '+8', '1A', 'Self/5 ft. Sphere', 'S,M', '1 round'],
      ['Mind Sliver', 'Fighter', 'INT 16', '1A', '60 ft.', 'V', '1 round'],
      ['Lightning Lure', 'Fighter', 'STR 16', '1A', 'Self/15 ft.', 'V', 'Instantaneous'],
      ['Shillelagh', 'Magic Initiate', '+10', '1BA', 'Self', 'V,S,M', '1 minute'],
      ['Guidance', 'Magic Initiate', '--', '1A', 'Touch', 'V,S', 'Concentration, up to 1 minute'],
      ['Shield', 'Fighter', '--', '1R', 'Self', 'V,S', '1 round'],
      ['Longstrider', 'Fighter', '--', '1A', 'Touch', 'V,S,M', '1 hour'],
      ['Expeditious Retreat', 'Fighter', '--', '1BA', 'Self', 'V,S', 'Concentration, up to 10 minutes'],
      ['Absorb Elements', 'Fighter', '--', '1R', 'Self', 'S', '1 round'],
      ['Healing Word', 'Magic Initiate', '--', '1BA', '60 ft.', 'V', 'Instantaneous'],
      ['Enlarge/Reduce', 'Fighter', 'CON 16', '1A', '30 ft.', 'V,S,M', 'Concentration, up to 1 minute'],
      ['Blindness/Deafness', 'Fighter', 'CON 16', '1A', '120 ft.', 'V', '1 minute'],
      ['Death Armor', 'Fighter', '--', '1A', 'Touch', 'V,S,M', '1 hour'],
      ['Mirror Image', 'Fighter', '--', '1A', 'Self', 'V,S', '1 minute']
    ]);
    // PDF p6 Prepared "O" on every row: leveled spells prepared, cantrips n/a.
    expect(rows.filter((r) => r.level > 0).every((r) => r.prepared === true)).toBe(true);
  });

  it('limited-use features and their costs', () => {
    const pool = (id: string) => d.resources.find((r) => r.id === id);
    expect(pool('feature/second-wind/second-wind')).toMatchObject({ max: 4, per: 'long-rest', shortRestRecovery: 1 }); // PDF p2 Second Wind 4 / Long Rest
    expect(d.actions.find((a) => a.id === 'feature/second-wind/second-wind')?.damageRolls).toEqual([
      { formula: '1d10+12', type: 'healing' } // PDF p1 "regain 1d10+12 HP"
    ]);
    expect(pool('feature/action-surge/action-surge')).toMatchObject({ max: 1, per: 'short-rest' }); // PDF p2 Action Surge 1 / Short Rest
    expect(pool('feature/indomitable/indomitable')).toMatchObject({ max: 1, per: 'long-rest' }); // PDF p3 Indomitable 1 / Long Rest
    expect(pool('trigger/giant-ancestry-hill/giant-ancestry-hill')).toMatchObject({ max: 4, per: 'long-rest' }); // PDF p1 Hill's Tumble 4 / Long Rest
    expect(d.availableActivations.find((a) => a.id === 'large-form')).toMatchObject({ usesMax: 1, cost: 'bonus' }); // PDF p1 Large Form 1 / Long Rest
    expect(pool('feat/mage-slayer/guarded-mind')).toMatchObject({ max: 1, per: 'short-rest' }); // PDF p4 Guarded Mind 1 / Short Rest
    // PDF p4 Luck Points 4 / Long Rest (the SRD row keeps one 4-point pool
    // per use: Advantage / Disadvantage).
    expect(pool('feat/lucky/luck-advantage')).toMatchObject({ max: 4, per: 'long-rest' });
    expect(pool('feat/lucky/luck-disadvantage')).toMatchObject({ max: 4, per: 'long-rest' });
    expect(pool('item/colossus/charges')).toMatchObject({ max: 6 }); // PDF p1 "6/6 Charges"
    // PDF p4 Shield Bash: "DC 17 Str. saving throw".
    expect(d.actions.find((a) => a.id === 'feat/shield-master/shield-bash')?.saveDC).toEqual({ ability: 'str', value: 17 });
    // PDF p2 Tactical Mind "Special" — spends Second Wind, no pool of its own.
    expect(d.resources.find((r) => r.sourceContent.slug === 'tactical-mind')).toBeUndefined();
    expect(d.validations.filter((v) => v.severity === 'error')).toEqual([]);
    expect(d.pendingFeatureChoices.filter((p) => p.unresolved)).toEqual([]);
  });

  it('equipment: names, quantities, weights, attunement, weight carried, currency', () => {
    const rows = inventoryRows(eldritch.CHARACTER, lookup);
    expect(rows.filter((r) => r.missing)).toEqual([]);
    // PDF p2 Eq 0–25 and p3 Eq 26–35: name, qty, weight.
    expect(rows.map((r) => [r.name, r.quantity, fmtWeight(r.totalWeight)])).toEqual([
      ['Headband of Intellect', 1, '--'],
      ['Potion of Climbing', 1, '--'],
      ['Ring of Spell Storing', 1, '--'],
      ['Clockwork Amulet', 1, '--'],
      ['Scroll of Blade Ward - Cantrip', 1, '--'],
      ['Scroll of Shield', 0, '--'],
      ['Scroll of Absorb Elements', 0, '--'],
      ['Potion of Growth', 0, '--'],
      ['Potion of Catspeed', 1, '--'],
      ['Colossus', 1, '4 lb.'],
      ['Shield', 1, '6 lb.'],
      ['Splint', 1, '60 lb.'],
      ['Plate', 1, '65 lb.'],
      ['Javelin', 10, '20 lb.'],
      ['Longbow', 1, '2 lb.'],
      ['Potion of Healing', 2, '1 lb.'],
      ['Torch', 1, '1 lb.'],
      ['Backpack', 1, '5 lb.'],
      ["Smith's Tools", 1, '8 lb.'],
      ["Carpenter's Tools", 1, '6 lb.'],
      ['sack of dried herbs', 1, '--'],
      ['Quarterstaff', 1, '4 lb.'],
      ['Pike', 1, '18 lb.'],
      ['Oil', 2, '2 lb.'],
      ['Rations', 10, '20 lb.'],
      ['Rope', 1, '5 lb.'],
      ['Tinderbox', 1, '1 lb.'],
      ['Torch', 10, '10 lb.'],
      ['Waterskin', 1, '5 lb.'],
      ['Caltrops', 20, '2 lb.'],
      ['Crowbar', 1, '5 lb.'],
      ['sack of dried herbs', 1, '--'],
      ['Broken Humunculus', 1, '--'],
      ['Cauldron of Plenty', 1, '--'],
      ['Mantle of the Bear Lord', 1, '--'],
      [
        'Evidence against Naerth Maxildanarr: leather-bound ledger, surveillance dossiers, intimidation records, payment records',
        1,
        '--'
      ]
    ]);
    // PDF p2 Attuned: Headband of Intellect, Ring of Spell Storing, Colossus.
    expect(rows.filter((r) => r.attuned).map((r) => r.name)).toEqual([
      'Headband of Intellect',
      'Ring of Spell Storing',
      'Colossus'
    ]);
    expect(totalCarriedWeight(rows)).toBe(250); // PDF p2 Weight Carried 250 lb.
    // PDF p2 Encumbered "0 lb." / Push-Drag-Lift "0 lb.": D&D Beyond's
    // encumbrance option is off. RAW (STR 20, Powerful Build → Large):
    expect(carryingCapacity(d.stats.abilities.str.score, d.stats.size, d.stats.traits)).toEqual({
      encumbered: 600,
      pushDragLift: 1200
    });
    expect(eldritch.CHARACTER.currency).toEqual({ cp: 0, sp: 0, ep: 0, gp: 1, pp: 0 }); // PDF p2 CP/SP/EP/GP/PP
  });
});

// Ogila's D&D Beyond export (Barbarian 12) is built on the 2014 rules; the
// owner converted her to 2024 (Orc, Wildspacer 2024, 2024 feats, 2024
// Zealot). The PDF is the source for who she is; every number below is the
// 2024 value, with the PDF's 2014 value noted where they differ.
// Resolution is production's — SRD rows win (loadAllPacks({ srdWins: true })).
describe('Ogila — Orc Zealot Barbarian 12 (2024 conversion of the D&D Beyond PDF)', () => {
  let lookup: ContentLookup;
  let d: Derived;
  const raging = (patch: Partial<CharacterDocument> = {}): CharacterDocument => ({
    ...ogila.CHARACTER,
    activations: { rage: { active: true, usesRemaining: 4 } },
    ...patch
  });
  beforeAll(() => {
    lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));
    d = derive(ogila.CHARACTER, lookup);
  });

  it('header, abilities, saves', () => {
    const h = headerInfo(ogila.CHARACTER, lookup);
    expect(h.classLevel).toBe('Barbarian 12'); // PDF p1 CLASS & LEVEL
    expect(h.classes[0].subclassName).toBe('Path of the Zealot');
    expect(h.species).toBe('Orc'); // PDF: Custom Lineage
    expect(h.background).toBe('Wildspacer');
    expect(h.experience).toBe('(Milestone)');

    const ab = d.stats.abilities;
    expect([ab.str.score, ab.str.mod]).toEqual([20, 5]); // PDF 18: +2 Wildspacer, +1 GWM, +1 PAM
    expect([ab.dex.score, ab.dex.mod]).toEqual([18, 4]); // PDF 18: +1 Wildspacer, +1 Sentinel
    expect([ab.con.score, ab.con.mod]).toEqual([14, 2]);
    expect([ab.int.score, ab.int.mod]).toEqual([12, 1]);
    expect([ab.wis.score, ab.wis.mod]).toEqual([13, 1]);
    expect([ab.cha.score, ab.cha.mod]).toEqual([13, 1]);

    const sv = d.stats.saves;
    expect([sv.str.bonus, sv.str.proficient, sv.str.advantage]).toEqual([9, true, false]); // PDF +8
    expect([sv.dex.bonus, sv.dex.proficient, sv.dex.advantage]).toEqual([4, false, true]); // Danger Sense
    expect([sv.con.bonus, sv.con.proficient]).toEqual([6, true]);
    expect([sv.int.bonus, sv.wis.bonus, sv.cha.bonus]).toEqual([1, 1, 1]);
  });

  it('skills and passives', () => {
    const sk = d.stats.skills;
    const row = (s: string) => [sk[s].bonus, sk[s].proficient];
    expect(row('acrobatics')).toEqual([4, false]);
    expect(row('animal-handling')).toEqual([1, false]);
    expect(row('arcana')).toEqual([1, false]);
    expect(row('athletics')).toEqual([9, true]); // Wildspacer; PDF +8
    expect(row('deception')).toEqual([1, false]);
    expect(row('history')).toEqual([1, false]);
    expect(row('insight')).toEqual([1, false]);
    expect(row('intimidation')).toEqual([5, true]); // class pick
    expect(row('investigation')).toEqual([1, false]);
    expect(row('medicine')).toEqual([1, false]);
    expect(row('nature')).toEqual([5, true]); // Primal Knowledge (L3)
    expect(row('perception')).toEqual([5, true]); // class pick
    expect(row('performance')).toEqual([1, false]);
    expect(row('persuasion')).toEqual([1, false]);
    expect(row('religion')).toEqual([1, false]);
    expect(row('sleight-of-hand')).toEqual([4, false]);
    expect(row('stealth')).toEqual([4, false]); // PDF P +8 — Custom Lineage's pick is gone
    expect(row('survival')).toEqual([5, true]); // Wildspacer
    expect(passiveScores(d.stats)).toEqual({ perception: 15, insight: 11, investigation: 11 }); // PDF 15 / 11 / 11
  });

  it('combat block: initiative, AC, PB, speed, HP, hit dice, senses, defenses', () => {
    expect(d.stats.initiative).toBe(4); // PDF +4
    expect(d.stats.initiativeAdvantage).toBe(true); // Feral Instinct
    // Unarmored Defense 16 + Lunar Dragon Raiment 1. PDF 19 adds a Shield;
    // owner: no shield (it stays in her inventory, unequipped).
    expect(d.stats.ac).toBe(17);
    expect(ogila.CHARACTER.inventory.find((s) => s.contentSlug === 'shield')).toMatchObject({ equipped: false });
    const noRaiment = ogila.CHARACTER.inventory.filter((s) => s.contentSlug !== 'lunar-dragon-raiment');
    expect(derive({ ...ogila.CHARACTER, inventory: noRaiment }, lookup).stats.ac).toBe(16);
    expect(d.stats.proficiencyBonus).toBe(4);
    expect(d.stats.speeds.walk).toBe(40); // Fast Movement
    expect(d.stats.hp.max).toBe(137); // 12 + 11 × 7 + 12 × 2 + Tough 24 (PDF 137)
    expect(d.stats.hp.current).toBe(137);
    expect(d.stats.hp.temp).toBe(0);
    const hitDie = (lookup({ kind: 'class', slug: 'barbarian' })!.data as { hitDie: number }).hitDie;
    expect(`${ogila.CHARACTER.classes[0].level}d${hitDie}`).toBe('12d12');
    expect(ogila.CHARACTER.heroicInspiration).toBe(false);
    expect(d.stats.senses.darkvision).toBe(120); // PDF 60 (Custom Lineage)
    expect([...d.stats.resistances].sort()).toEqual(['cold', 'fire']); // PDF Defenses
    expect(d.stats.traits).not.toContain('powerful-build'); // 2024 Orc
  });

  it('proficiencies & training, languages', () => {
    expect([...d.stats.armorProficiencies].sort()).toEqual(['light', 'medium', 'shield']);
    expect([...d.stats.weaponProficiencies].sort()).toEqual(['martial', 'simple']);
    expect([...d.stats.tools].sort()).toEqual(['navigators-tools', 'vehicles-space']);
    expect([...d.stats.languages].sort()).toEqual(['common', 'undercommon']);
  });

  it('weapon attacks & cantrips', () => {
    const rows = weaponAttackRows(d, lookup);
    expect(rows.map((r) => [r.name, r.hit, r.damage, r.notes])).toEqual([
      // PDF "Bonus Action Attack" +8 / 1d4+4 Bludgeoning. 2024 Pole Strike
      // uses the wielded weapon's ability (STR) and its magic bonus
      // (Elven Scorn +1): +5 STR +4 PB +1, 1d4 +5 +1.
      ['Pole Strike (Bonus-Action Butt-End)', '+10', '1d4+6 Bludgeoning', ''],
      // PDF +4; grimoire falls back to INT for a character with no
      // spellcasting ability (INT +1 + PB 4). Owner's decision: keep
      // grimoire's calculated +5.
      ['Ray of Frost', '+5', '3d8 Cold', 'V/S'],
      // PDF +9 / 1d10+5 Slashing (+2d6 Piercing); Great Weapon Master's
      // +PB on a Heavy weapon replaces the PDF's "GWM Elven Scorn" −5/+10 row.
      ['Elven Scorn', '+10', '1d10+10 Slashing + 2d6 Piercing', 'Martial, Heavy, Reach, Two-Handed, Cleave'],
      ['Javelin', '+9', '1d6+5 Piercing', 'Simple, Thrown, Slow, Range (30/120)'] // PDF +8 / 1d6+4
    ]);
    const scorn = (doc: CharacterDocument) =>
      derive(doc, lookup).actions.find((a) => a.sourceContent.slug === 'elven-scorn')!;
    // Heavy Weapon Mastery is a default-on toggle; off, the +4 goes.
    expect(scorn({ ...ogila.CHARACTER, modifierToggles: { 'gwm-heavy-weapon-mastery': false } }).damageRolls).toEqual([
      { formula: '1d10+6', type: 'slashing' },
      { formula: '2d6', type: 'piercing' }
    ]);
    const es = d.actions.find((a) => a.sourceContent.slug === 'elven-scorn')!;
    expect(es.attackCount).toBe(2); // Extra Attack
    expect(es.weaponMastery).toBe('cleave');
    expect(d.actions.find((a) => a.sourceContent.slug === 'javelin')?.weaponMastery).toBeUndefined();
    // The four mastery picks, on the weapons themselves.
    const armed = derive(
      {
        ...ogila.CHARACTER,
        inventory: ['halberd', 'pike', 'maul', 'spear'].map((slug) => ({
          contentKind: 'item',
          contentSlug: slug,
          version: 1,
          equipped: true,
          attuned: false
        }))
      },
      lookup
    );
    const mastery = (slug: string) => armed.actions.find((a) => a.sourceContent.slug === slug)?.weaponMastery;
    expect(['halberd', 'pike', 'maul', 'spear'].map(mastery)).toEqual(['cleave', 'push', 'topple', 'sap']);
  });

  it('while raging: Rage Damage, Divine Fury, Brutal Strike, Strength-based Primal Knowledge', () => {
    const r = derive(
      raging({ modifierToggles: { 'reckless-attack-toggle': true, 'brutal-strike': true } }),
      lookup
    );
    const dmg = (slug: string) => r.actions.find((a) => a.sourceContent.slug === slug)!.damageRolls;
    expect(dmg('elven-scorn')).toEqual([
      { formula: '1d10+13', type: 'slashing' }, // +5 STR, +1, +4 GWM, +3 Rage
      { formula: '2d6', type: 'piercing' },
      { formula: '1d10', type: 'slashing' }, // Brutal Strike
      { formula: '1d6+6', type: 'radiant' } // Divine Fury: 1d6 + half barbarian level
    ]);
    // 2024 Rage Damage and Divine Fury reach Strength-based thrown weapons.
    expect(dmg('javelin')).toEqual([
      { formula: '1d6+8', type: 'piercing' },
      { formula: '1d10', type: 'piercing' },
      { formula: '1d6+6', type: 'radiant' }
    ]);
    expect(dmg('polearm-master')).toEqual([
      { formula: '1d4+9', type: 'bludgeoning' }, // +5 STR, +1 Elven Scorn, +3 Rage
      { formula: '1d10', type: 'bludgeoning' },
      { formula: '1d6+6', type: 'radiant' }
    ]);
    const necrotic = derive(
      raging({ featureChoices: { ...ogila.CHARACTER.featureChoices, 'divine-fury': { modifierFromChoice: { option: 'necrotic' } } } }),
      lookup
    );
    expect(necrotic.actions.find((a) => a.sourceContent.slug === 'elven-scorn')!.damageRolls).toContainEqual({
      formula: '1d6+6',
      type: 'necrotic'
    });
    expect([...r.stats.resistances].sort()).toEqual(['bludgeoning', 'cold', 'fire', 'piercing', 'slashing']);
    expect(r.stats.saves.str.advantage).toBe(true);
    const sk = r.stats.skills;
    for (const [skill, bonus] of [
      ['acrobatics', 5],
      ['intimidation', 9],
      ['perception', 9],
      ['stealth', 5],
      ['survival', 9]
    ] as const) {
      expect([sk[skill].ability, sk[skill].bonus, sk[skill].advantage]).toEqual(['str', bonus, true]);
    }
    expect([sk.athletics.bonus, sk.athletics.advantage]).toEqual([9, true]);
    expect(sk.nature.ability).toBe('int');
    // Passives stay on the skill's own ability: Primal Knowledge's Strength
    // option and Rage's Strength-check Advantage are for rolls (it read
    // 10 + 9 + 5 = 24 while raging).
    expect(r.stats.passivePerception).toBe(15);
    expect(passiveScores(r.stats)).toEqual(passiveScores(d.stats));
    expect(r.triggers.find((t) => t.id === 'fanatical-focus')?.grants).toEqual({ type: 'force-reroll', bonus: 3 });
  });

  it('actions, bonus actions, reactions and their resources', () => {
    const rage = d.availableActivations.find((a) => a.id === 'rage')!;
    expect(rage).toMatchObject({
      usesMax: 5, // PDF 5 / Long Rest
      refreshOn: 'long-rest',
      shortRestRecovery: 1,
      cost: 'bonus',
      duration: '10 minutes',
      condition: 'rage'
    });
    const pool = (id: string) => d.resources.find((r) => r.id === id);
    expect(pool('feature/warrior-of-the-gods/warrior-of-the-gods')).toMatchObject({ max: 6, per: 'long-rest' });
    expect(d.actions.find((a) => a.id === 'feature/warrior-of-the-gods/warrior-of-the-gods')).toMatchObject({
      cost: 'bonus',
      damageRolls: [{ formula: '1d12', type: 'healing' }]
    });
    expect(pool('feature/zealous-presence/zealous-presence')).toMatchObject({ max: 1, per: 'long-rest' });
    expect(d.actions.find((a) => a.id === 'feature/zealous-presence/zealous-presence')).toMatchObject({
      cost: 'bonus',
      alternativeCosts: [{ kind: 'activation-uses', activation: 'rage', amount: 1 }]
    });
    expect(pool('trigger/fanatical-focus/fanatical-focus')).toMatchObject({ max: 1, per: 'activation:rage' });
    expect(rage.resetsResources).toEqual(['trigger/fanatical-focus/fanatical-focus']);
    expect(pool('feature/adrenaline-rush/adrenaline-rush-dash')).toMatchObject({ max: 4, per: 'short-rest' });
    expect(d.actions.find((a) => a.id === 'feature/adrenaline-rush/adrenaline-rush-dash')?.grants).toEqual({ tempHp: 4 });
    expect(pool('trigger/relentless-endurance/relentless-endurance')).toMatchObject({ max: 1, per: 'long-rest' });
    const rr = d.triggers.find((t) => t.id === 'relentless-rage-save')!;
    expect(rr.grants).toMatchObject({ type: 'set-hp', value: 24, save: { ability: 'con', dc: { base: 10 } } });

    const econ = actionsByEconomy(d);
    const list = (g: keyof typeof econ) => econ[g].map((e) => [e.name, e.uses]);
    expect(list('bonus')).toEqual([
      ['Adrenaline Rush', '4 / Short Rest'],
      ['Warrior of the Gods', '6 / Long Rest'],
      ['Zealous Presence', '1 / Long Rest'],
      ['Rage', '5 / Long Rest (1 back per Short Rest)'],
      ['Hew', null] // GWM: Bonus Action attack after a crit or a kill
    ]);
    expect(list('reaction')).toEqual([
      ['Reactive Strike', null], // PAM (PDF "Polearm Master - Opportunity Attack")
      ['Guardian', null] // Sentinel 2024
    ]);
    expect(list('other')).toEqual([
      ['Relentless Endurance', '1 / Long Rest'],
      ['Relentless Rage', null],
      ['Fanatical Focus', '1 / Rage']
    ]);
    expect(d.toggles.map((t) => [t.id, t.currentlyEnabled])).toEqual([
      ['gwm-heavy-weapon-mastery', true],
      // Sentinel's Halt only rides an Opportunity Attack: off by default.
      ['sentinel-halt', false],
      ['reckless-attack-toggle', false],
      ['brutal-strike', false]
    ]);
    expect(d.stats.traits).toEqual(expect.arrayContaining(['brutal-strike', 'instinctive-pounce']));
    expect(d.validations.filter((v) => v.severity === 'error')).toEqual([]);
    expect(d.validations.filter((v) => v.code === 'content-missing')).toEqual([]);
    expect(d.pendingFeatureChoices.filter((p) => p.unresolved)).toEqual([]);
    expect(d.pendingFeatureChoices.map((p) => p.featureSlug)).not.toContain('primal-knowledge-l10');
  });

  it('features & traits: 2024 rows only, Tough from the background', () => {
    const sections = featuresAndTraits(ogila.CHARACTER, d, lookup);
    const names = (key: string) => sections.find((s) => s.key === key)!.entries.map((e) => e.name);
    expect(names('feats')).toEqual(['Tough', 'Great Weapon Master', 'Polearm Master', 'Sentinel']);
    expect(sections.find((s) => s.key === 'feats')!.entries.map((e) => e.source)).toEqual([
      'SRD 5.2',
      'SRD 5.2',
      'SRD 5.2',
      'SRD 5.2'
    ]);
    expect(names('species')).toEqual(['Adrenaline Rush', 'Relentless Endurance']);
    const barbarian = sections.find((s) => s.title === 'Barbarian Features')!.entries.map((e) => e.name);
    expect(barbarian).toEqual(
      expect.arrayContaining([
        'Rage',
        'Unarmored Defense (Barbarian)',
        'Weapon Mastery',
        'Danger Sense',
        'Reckless Attack',
        'Primal Knowledge',
        'Extra Attack',
        'Fast Movement',
        'Feral Instinct',
        'Instinctive Pounce',
        'Brutal Strike',
        'Relentless Rage',
        'Divine Fury',
        'Warrior of the Gods',
        'Fanatical Focus',
        'Zealous Presence'
      ])
    );
    expect(sections.flatMap((s) => s.entries).filter((e) => e.source === 'PHB')).toEqual([]);
  });

  it('equipment, weight carried, capacity, currency', () => {
    const rows = inventoryRows(ogila.CHARACTER, lookup);
    expect(rows.filter((r) => r.missing)).toEqual([]);
    // PDF p2 Eq 0–22, less the weightless "GWM Elven Scorn" custom row.
    expect(rows.map((r) => [r.name, r.quantity, fmtWeight(r.totalWeight)])).toEqual([
      ['Bag of Holding', 1, '15 lb.'],
      ['Lunar Dragon Raiment', 1, '--'],
      ['Elven Scorn', 1, '6 lb.'],
      ['Shield', 1, '6 lb.'],
      ['Javelin', 4, '8 lb.'],
      ['Spear', 1, '3 lb.'],
      ['Halberd', 1, '6 lb.'],
      ['Maul', 1, '10 lb.'],
      ['GWM Maul', 1, '10 lb.'],
      ['Pike', 1, '18 lb.'],
      ['Backpack', 1, '5 lb.'],
      ["Clothes, Traveler's", 1, '4 lb.'],
      ['Grappling Hook', 1, '4 lb.'],
      ['Pouch', 1, '1 lb.'],
      ['Rope, Hempen (50 feet)', 1, '10 lb.'],
      ['Bedroll', 1, '7 lb.'],
      ['Mess Kit', 1, '1 lb.'],
      ['Rations (1 day)', 10, '20 lb.'],
      ['Rope, Hempen (50 feet)', 1, '10 lb.'],
      ['Tinderbox', 1, '1 lb.'],
      ['Torch', 8, '8 lb.'],
      ['Waterskin', 1, '5 lb.']
    ]);
    expect(rows.filter((r) => r.attuned).map((r) => r.name)).toEqual(['Lunar Dragon Raiment', 'Elven Scorn']);
    expect(totalCarriedWeight(rows)).toBe(158); // PDF 158 lb.
    // PDF 270 / 540 (STR 18); 2024 Orc has no Powerful Build.
    expect(carryingCapacity(d.stats.abilities.str.score, d.stats.size, d.stats.traits)).toEqual({
      encumbered: 300,
      pushDragLift: 600
    });
    expect(ogila.CHARACTER.currency).toEqual({ cp: 0, sp: 0, ep: 0, gp: 80, pp: 0 });
    const spells = spellTable(ogila.CHARACTER, d, lookup).flatMap((g) => g.rows);
    expect(spells.map((r) => [r.name, r.source, r.saveAtk, r.time, r.range, r.components, r.duration])).toEqual([
      // PDF p5 shows +4; owner's decision: keep grimoire's calculated +5.
      ['Ray of Frost', 'Lunar Dragon Raiment', '+5', '1A', '60 ft.', 'V,S', 'Instantaneous']
    ]);
  });
});
