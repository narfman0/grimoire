// Regression tests for the grimoire-packs rows added or fixed bringing the
// party's D&D Beyond characters to parity (phase 2, content batch): 2014
// feats and species under `-2014` slugs, PHB 2014 species, concrete magic
// armor variants, bound +N weapons, Arcane Shot options and gear names.
// Characters are synthetic; assertions are on mechanics only.
//
// Env-gated like packs-validation: skipped unless GRIMOIRE_PACKS_DIR points
// at a grimoire-packs checkout.
//   pnpm validate:packs   (runs this file with packs-validation; GRIMOIRE_PACKS_DIR defaults to ../grimoire-packs)

import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync } from 'node:fs';
import { enumeratePackRows, findPackDirs, readPackMeta } from '../pack-walk';
import { derive } from '$lib/rules/derive';
import type { CharacterDocument, ContentLookup, ContentRow } from '$lib/rules/types';
import { loadAllPacks as loadRepoPacks } from '$lib/rules/__tests__/setup/load-packs';

const envDir = process.env.GRIMOIRE_PACKS_DIR;
const PACKS_DIR = envDir && existsSync(envDir) ? envDir : null;

/** `${kind}/${slug}` → the row the app resolves: the global SRD row first,
 *  else the highest version across packs (later pack wins a tie). */
const lookupMap = new Map<string, ContentRow>();
/** `${pack}/${kind}/${slug}` → row, for per-pack assertions. */
const byPack = new Map<string, ContentRow>();
const lookup: ContentLookup = (ref) => lookupMap.get(`${ref.kind}/${ref.slug}`);

function pc(over: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'packs-parity',
    name: 'Parity',
    classes: [{ slug: 'fighter', level: 4, hpRolledPerLevel: [10, 6, 6, 6] }],
    species: { kind: 'species', slug: 'human' },
    feats: [],
    abilityScores: { str: 16, dex: 14, con: 14, int: 12, wis: 10, cha: 8 },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 10,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...over
  };
}

function wearing(...slugs: string[]) {
  return slugs.map((s) => ({ contentKind: 'item' as const, contentSlug: s, version: 1, equipped: true, attuned: false }));
}

describe.skipIf(!PACKS_DIR)('grimoire-packs parity rows (GRIMOIRE_PACKS_DIR)', () => {
  beforeAll(async () => {
    const srd = loadRepoPacks({ srdWins: true });
    for (const [key, row] of srd) if (row.source === 'srd-5.2') lookupMap.set(key, row);
    const entries: Array<{ dir: string; slug: string }> = [];
    for (const dir of await findPackDirs(PACKS_DIR!)) entries.push({ dir, slug: (await readPackMeta(dir)).slug });
    entries.sort((a, b) => a.slug.localeCompare(b.slug));
    for (const { dir, slug } of entries) {
      for (const { row } of (await enumeratePackRows(dir)).rows) {
        const full: ContentRow = {
          kind: row.kind,
          slug: row.slug,
          version: row.version ?? 1,
          name: row.name,
          source: row.source ?? slug,
          data: row.data
        };
        byPack.set(`${slug}/${row.kind}/${row.slug}`, full);
        const key = `${row.kind}/${row.slug}`;
        const cur = lookupMap.get(key);
        if (cur?.source === 'srd-5.2') continue;
        if (!cur || full.version >= cur.version) lookupMap.set(key, full);
      }
    }
  }, 60_000);

  describe('2014 feats under -2014 slugs', () => {
    // Regression: both handbooks are imported by one owner, so PHB 2014's
    // feat/polearm-master@1 was overwritten by PHB 2024's, and the global
    // SRD row shadowed both — 2014 characters got 2024 mechanics.
    it('no PHB 2014 feat shares a slug with an SRD or PHB 2024 feat', () => {
      const p14 = [...byPack.keys()].filter((k) => k.startsWith('players-handbook-2014/feat/'));
      const clashes = p14
        .map((k) => k.slice('players-handbook-2014/'.length))
        .filter((k) => lookupMap.get(k)?.source === 'srd-5.2' || byPack.has(`players-handbook-2024/${k}`));
      expect(clashes).toEqual([]);
    });

    it('carries the 2014 rows the party uses', () => {
      for (const slug of [
        'great-weapon-master', 'polearm-master', 'sentinel', 'crossbow-expert', 'sharpshooter',
        'war-caster', 'spell-sniper', 'resilient', 'tough', 'lucky', 'moderately-armored'
      ]) {
        const row = lookup({ kind: 'feat', slug: `${slug}-2014` });
        expect(row?.source, slug).toBe('players-handbook-2014');
      }
    });

    it('2014 Polearm Master has no +1 ability pick; 2014 Tough adds 2 HP per level', () => {
      const pam = lookup({ kind: 'feat', slug: 'polearm-master-2014' })!;
      expect(Object.keys((pam.data.choices as Record<string, unknown> | undefined) ?? {})).not.toContain('asi');
      const base = derive(pc(), lookup);
      const tough = derive(pc({ feats: [{ kind: 'feat', slug: 'tough-2014', version: 1 }] }), lookup);
      expect(tough.stats.hp.max - base.stats.hp.max).toBe(8);
    });

    it('2014 Resilient grants the save proficiency', () => {
      const d = derive(
        pc({ feats: [{ kind: 'feat', slug: 'resilient-2014', version: 1, choices: { asi: { ability: 'wis' }, savingThrow: { ability: 'wis' } } }] }),
        lookup
      );
      expect(d.stats.saves.wis.proficient).toBe(true);
      expect(d.stats.abilities.wis.score).toBe(11);
    });
  });

  describe('PHB 2014 species', () => {
    // Regression: Variant Human and Forest Gnome didn't exist, which blocked
    // creating Rin, Flux, Filius and Gerbo (Gerbo's speed 30 vs 25).
    it('Variant Human: +1/+1, a skill and a feat', () => {
      const d = derive(
        pc({
          species: {
            kind: 'species',
            slug: 'variant-human',
            choices: {
              asi: { ability: 'con' },
              modifierFromChoice: { option: 'second-asi-dex' },
              skillProficiency: { skill: 'athletics' },
              feat: { slug: 'tough-2014' }
            }
          }
        }),
        lookup
      );
      const base = derive(pc({ species: { kind: 'species', slug: 'variant-human' } }), lookup);
      expect(d.stats.abilities.con.score).toBe(15);
      expect(d.stats.abilities.dex.score).toBe(15);
      expect(d.stats.skills.athletics.proficient).toBe(true);
      expect(d.stats.speeds.walk).toBe(30);
      // Tough (8 HP at level 4) plus CON 14 → 15 doesn't move the modifier.
      expect(d.stats.hp.max - base.stats.hp.max).toBe(8);
    });

    it('Forest Gnome: small, speed 25, +2 INT +1 DEX, darkvision', () => {
      const d = derive(pc({ species: { kind: 'species', slug: 'forest-gnome' } }), lookup);
      expect(d.stats.speeds.walk).toBe(25);
      expect(d.stats.abilities.int.score).toBe(14);
      expect(d.stats.abilities.dex.score).toBe(15);
    });

    it('Halfling, Goliath and Aasimar have 2014 rows', () => {
      expect(derive(pc({ species: { kind: 'species', slug: 'halfling-2014' } }), lookup).stats.speeds.walk).toBe(25);
      const goliath = derive(pc({ species: { kind: 'species', slug: 'goliath-2014' } }), lookup);
      expect(goliath.stats.abilities.str.score).toBe(18);
      expect(goliath.stats.skills.athletics.proficient).toBe(true);
      const aasimar = derive(pc({ species: { kind: 'species', slug: 'aasimar-2014' } }), lookup);
      expect(aasimar.stats.abilities.cha.score).toBe(10);
    });
  });

  describe('magic armor variants give AC', () => {
    // Regressions: Adamantine Half Plate (Deric 14 vs 19), Cast-Off Armor
    // (Gerbo 13 vs 17) and Glamoured Studded Leather (Lando 15 vs 17) had
    // no armor body, so AC fell back to 10 + DEX.
    it.each([
      ['adamantine-half-plate', 17], // 15 + DEX 2
      ['adamantine-plate', 18],
      ['cast-off-armor-half-plate', 17],
      ['glamoured-studded-leather', 15], // 12 + DEX 2 + 1
      ['studded-leather-plus-1', 15]
    ])('%s → AC %i', (slug, ac) => {
      expect(derive(pc({ inventory: wearing(slug) }), lookup).stats.ac).toBe(ac);
    });

    it('a +1 shield adds 3', () => {
      expect(derive(pc({ inventory: wearing('chain-mail', 'shield-plus-1') }), lookup).stats.ac).toBe(19);
    });
  });

  // Regression: +N Weapon rows had no base weapon binding, so "Greatsword,
  // +1" produced no attack (Flux).
  it('a +1 Weapon bound to a greatsword attacks as a +1 greatsword', () => {
    const d = derive(
      pc({
        inventory: [{ contentKind: 'item', contentSlug: '1-weapon', version: 1, equipped: true, attuned: false, choices: { baseWeapon: 'greatsword' } }]
      }),
      lookup
    );
    const atk = d.actions.find((a) => a.sourceContent.slug === '1-weapon' && a.type === 'attack')!;
    expect(atk.attackBonus).toBe(6); // STR +3, PB +2, +1
    expect(atk.damageRolls?.[0].formula).toBe('2d6+4');
  });

  // Regression: Arcane Shot options had no rows (ivantheaite).
  it('Arcane Shot options are a level-scaled menu with save DC 8 + PB + INT', () => {
    const d = derive(
      pc({
        classes: [{ slug: 'fighter', level: 10, subclass: 'arcane-archer', hpRolledPerLevel: [10, ...Array(9).fill(6)] }],
        featureChoices: { 'arcane-shot-options': { modifierFromChoice: { options: ['seeking-arrow', 'bursting-arrow'] } } }
      }),
      lookup
    );
    const seeking = d.actions.find((a) => a.id.includes('seeking-arrow'))!;
    expect(seeking.saveDC).toEqual({ ability: 'dex', value: 13 }); // 8 + PB 4 + INT 1
    expect(d.actions.some((a) => a.id.includes('bursting-arrow'))).toBe(true);
  });

  // Regression: Arcane Archer Lore granted both Arcana and Nature; the rule
  // is one of the two (ivantheaite: nature 6 vs 2).
  it('Arcane Archer Lore grants only the picked skill', () => {
    const d = derive(
      pc({
        classes: [{ slug: 'fighter', level: 3, subclass: 'arcane-archer', hpRolledPerLevel: [10, 6, 6] }],
        featureChoices: { 'arcane-archer-lore': { skillProficiency: { skill: 'arcana' } } }
      }),
      lookup
    );
    expect(d.stats.skills.arcana.proficient).toBe(true);
    expect(d.stats.skills.nature.proficient).toBe(false);
  });

  describe('round 2: deliberate winners and the last content gaps', () => {
    // Regression: three packs define species/tortle@1 and the tree's
    // last-wins pick was tortle-package's 2014 row (STR +2 / WIS +1), not
    // the Monsters of the Multiverse tortle Ray's D&D Beyond build uses
    // (Ray: STR 4 vs 6 in the tree index). MotM's row is version 2 now.
    it('species/tortle resolves to the MotM row: no fixed ability bonus, a skill pick', () => {
      const t = lookup({ kind: 'species', slug: 'tortle' })!;
      expect(t.source).toBe('monsters-of-the-multiverse');
      expect(t.version).toBe(2);
      const mods = (t.data.modifiers as Array<{ target: string }>).map((m) => m.target);
      expect(mods.some((x) => x.startsWith('ability.'))).toBe(false);
      expect((t.data.choices as Record<string, unknown>).skillProficiency).toBeDefined();
    });

    // Regression: Tasha's 2014 feats shared slugs with PHB 2024's (prod
    // resolved PHB 2024's Piercer and Skill Expert for Rin, the tree
    // Tasha's), so which rule a character got depended on push order.
    it('no 2014-era feat shares a slug with an SRD or PHB 2024 feat', () => {
      const clashes = [...byPack.keys()]
        .filter((k) => /^(players-handbook-2014|tashas-cauldron-of-everything|xanathars-guide-to-everything)\/feat\//.test(k))
        .map((k) => k.slice(k.indexOf('/') + 1))
        .filter((k) => lookupMap.get(k)?.source === 'srd-5.2' || byPack.has(`players-handbook-2024/${k}`));
      expect(clashes).toEqual([]);
      for (const slug of ['piercer', 'skill-expert', 'shadow-touched', 'fey-touched', 'metamagic-adept']) {
        expect(lookup({ kind: 'feat', slug: `${slug}-2014` })?.source, slug).toBe('tashas-cauldron-of-everything');
      }
    });

    // Regression: Battle Ready's INT for magic weapons wasn't modelled
    // (Gerbo's Rifle of Fish Command +7 vs +8).
    it('Battle Ready attacks with INT using a magic weapon, not a plain one', () => {
      const smith = (slug: string) =>
        derive(
          pc({
            classes: [{ slug: 'artificer', level: 3, subclass: 'battle-smith', hpRolledPerLevel: [8, 5, 5] }],
            abilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 10, cha: 8 },
            inventory: [
              { contentKind: 'item', contentSlug: slug, version: 1, equipped: true, attuned: false, ...(slug === '1-weapon' ? { choices: { baseWeapon: 'shortsword' } } : {}) }
            ]
          }),
          lookup
        ).actions.find((a) => a.sourceContent.slug === slug && a.type === 'attack')!;
      expect(smith('1-weapon').attackBonus).toBe(4 + 2 + 1); // INT +4, PB +2, +1
      expect(smith('shortsword').attackBonus).toBe(2 + 2); // DEX +2, PB +2
    });

    // Regression: companion rows carried no hit points or owner numbers, so
    // the sync kept its own HP table and the statblock showed AC/attacks
    // without the controller's numbers.
    it('the Steel Defender and the 2024 Beast of the Land scale with their owner', () => {
      const owner = (classes: CharacterDocument['classes'], slug: string, scores: CharacterDocument['abilityScores']) =>
        derive(
          pc({
            classes,
            abilityScores: scores,
            companions: [{ slug, name: slug, sourceContent: { kind: 'feature', slug: 'x' }, currentHp: 1, maxHp: 1, status: 'summoned' }]
          }),
          lookup
        );
      const sd = owner(
        [{ slug: 'artificer', level: 11, subclass: 'battle-smith', hpRolledPerLevel: [8, ...Array(10).fill(5)] }],
        'steel-defender',
        { str: 10, dex: 14, con: 14, int: 18, wis: 10, cha: 8 }
      );
      const c = sd.companions!.find((x) => x.slug === 'steel-defender')!;
      expect(c.statblock.maxHp).toBe(2 + 4 + 55);
      expect(c.statblock.actions[0].attackBonus).toBe(sd.stats.spellAttackBonus);
      expect(c.statblock.saves.dex).toBe(1 + 4);
      const rg = owner(
        [{ slug: 'ranger', level: 11, subclass: 'beast-master', hpRolledPerLevel: [10, ...Array(10).fill(6)] }],
        'beast-of-the-land',
        { str: 10, dex: 16, con: 14, int: 8, wis: 16, cha: 8 }
      );
      const b = rg.companions!.find((x) => x.slug === 'beast-of-the-land')!;
      expect(b.statblock.ac).toBe(13 + 3);
      expect(b.statblock.maxHp).toBe(60);
      expect(b.statblock.actions[0]).toMatchObject({ damage: [{ dice: '1d8 + 2 + 3', type: 'slashing' }] });
      // Tasha's blocks keep their own slugs.
      expect(lookup({ kind: 'monster', slug: 'beast-of-the-land-2014' })?.source).toBe('tashas-cauldron-of-everything');
    });

    // Regression: no row for D&D Beyond's "Rifle, Hunting" (Gerbo's +1 rifle
    // had no attack).
    it('a +1 Weapon bound to a hunting rifle swings 2d10 + DEX + 1', () => {
      const d = derive(
        pc({
          classes: [{ slug: 'fighter', level: 1, hpRolledPerLevel: [10] }],
          inventory: [{ contentKind: 'item', contentSlug: '1-weapon', version: 1, equipped: true, attuned: false, choices: { baseWeapon: 'rifle-hunting' } }]
        }),
        lookup
      );
      const atk = d.actions.find((a) => a.sourceContent.slug === '1-weapon' && a.type === 'attack')!;
      expect(atk.attackBonus).toBe(2 + 2 + 1);
      expect(atk.damageRolls?.[0].formula).toBe('2d10+3');
    });

    // Regression: Reveler's Concertina's +2 to the spell save DC didn't
    // reach the headline DC (Filius 17 vs 19).
    it("Reveler's Concertina raises a bard's spell save DC by 2", () => {
      const bard = (inv: CharacterDocument['inventory']) =>
        derive(
          pc({
            classes: [{ slug: 'bard', level: 5, hpRolledPerLevel: [8, 5, 5, 5, 5] }],
            abilityScores: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
            inventory: inv
          }),
          lookup
        ).stats.spellSaveDC;
      const slot = { contentKind: 'item' as const, contentSlug: 'revelers-concertina', version: 1, equipped: true, attuned: true };
      expect(bard([slot])).toBe(bard([])! + 2);
    });
  });

  it('has the gear, ammunition and spells the inventories name', () => {
    for (const [kind, slug] of [
      ['item', 'crossbow-bolts'], ['item', 'common-clothes'], ['item', 'costume-clothes'], ['item', 'signet-ring'],
      ['item', 'block-of-incense'], ['item', 'amethyst'], ['item', 'diamond'], ['item', 'emerald'],
      ['item', 'boomerang'], ['item', 'leather'], ['item', 'dice-set'], ['item', 'zulkoon'], ['spell', 'astral-flood']
    ]) {
      expect(lookup({ kind, slug }), `${kind}/${slug}`).toBeDefined();
    }
  });
});
