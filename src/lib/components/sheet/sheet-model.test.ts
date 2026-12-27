import { describe, it, expect } from 'vitest';
import { derive } from '$lib/rules/derive';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import * as ray from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';
import type { ContentRow } from '$lib/rules/types';
import {
  advancementLabel,
  carryingCapacity,
  featuresAndTraits,
  fmtWeight,
  headerInfo,
  inventoryRows,
  spellDurationLabels,
  spellRangeLabel,
  spellTable,
  spellTimeLabel,
  totalCarriedWeight,
  weaponAttackRows
} from './sheet-model';

const PACKS = loadAllPacks();
const lookup = ray.makeLookup(PACKS);
const derived = derive(ray.CHARACTER, lookup);

describe('sheet-model (Ray)', () => {
  it('header: display names and milestone advancement', () => {
    const h = headerInfo(ray.CHARACTER, lookup);
    expect(h.classLevel).toBe('Wizard 11');
    expect(h.classes[0].subclassName).toBe('Chronurgy Magic');
    expect(h.species).toBe('Tortle');
    expect(h.background).toBe('Custom Background');
    expect(h.experience).toBe('(Milestone)');
    expect(advancementLabel({ advancement: { mode: 'xp', xp: 6500 } })).toBe('6,500 XP');
    expect(advancementLabel({})).toBeNull();
  });

  it('inventory: name overrides, quantities, weight overrides and custom slots', () => {
    const rows = inventoryRows(ray.CHARACTER, lookup);
    expect(rows).toHaveLength(ray.CHARACTER.inventory.length);
    const knock = rows.find((r) => r.slot.contentSlug === 'scroll-of-knock')!;
    expect(knock.name).toBe('spell scroll of knock');
    const rations = rows.find((r) => r.slot.contentSlug === 'rations')!;
    expect(rations.quantity).toBe(10);
    expect(fmtWeight(rations.totalWeight)).toBe('20 lb.');
    const amulet = rows.find((r) => r.slot.contentSlug === 'amulet-of-health')!;
    expect(fmtWeight(amulet.totalWeight)).toBe('--'); // weight zeroed on the slot
    const custom = rows.find((r) => r.custom)!;
    expect(custom.name).toBe('scrolls');
    expect(custom.missing).toBe(false);
    expect(fmtWeight(rows.find((r) => r.slot.contentSlug === 'potion-of-healing')!.totalWeight)).toBe('0.5 lb.');
    expect(totalCarriedWeight(rows)).toBe(151);
  });

  it('carrying capacity scales with STR and size', () => {
    expect(carryingCapacity(6, 'medium')).toEqual({ encumbered: 90, pushDragLift: 180 });
    expect(carryingCapacity(6, 'large')).toEqual({ encumbered: 180, pushDragLift: 360 });
    expect(carryingCapacity(10, 'tiny')).toEqual({ encumbered: 75, pushDragLift: 150 });
    // Regression: Powerful Build's trait was never read (Goliath: Large).
    expect(carryingCapacity(20, 'medium', ['powerful-build'])).toEqual({ encumbered: 600, pushDragLift: 1200 });
    expect(carryingCapacity(20, 'gargantuan', ['powerful-build'])).toEqual({ encumbered: 2400, pushDragLift: 4800 });
  });

  it('features & traits: class/subclass/species/feats with uses, costs and choices', () => {
    const sections = featuresAndTraits(ray.CHARACTER, derived, lookup);
    const byTitle = new Map(sections.map((s) => [s.title, s]));
    const wizard = byTitle.get('Wizard Features')!;
    const names = wizard.entries.map((e) => e.name);
    expect(names).toContain('Arcane Recovery');
    expect(names).toContain('Chronurgy Magic');
    expect(names).not.toContain('Spell Mastery'); // level 18
    const stasis = wizard.entries.find((e) => e.name === 'Momentary Stasis')!;
    expect(stasis.level).toBe(6);
    expect(stasis.badges).toEqual(['5 / Long Rest', '1 Action']);
    const abeyance = wizard.entries.find((e) => e.name === 'Arcane Abeyance')!;
    expect(abeyance.badges).toEqual(['1 / Short Rest', 'Special']);
    const shift = wizard.entries.find((e) => e.name === 'Chronal Shift')!;
    expect(shift.badges).toEqual(['2 / Long Rest', '1 Reaction']);
    const scholar = wizard.entries.find((e) => e.key.endsWith(':scholar'))!;
    expect(scholar.choices).toEqual(['Expertise: Arcana']);

    const species = byTitle.get('Tortle Species Traits')!;
    const shell = species.entries.find((e) => e.name === 'Shell Defense')!;
    expect(shell.badges).toEqual(['Withdraw: 1 Action', 'Emerge: 1 Bonus Action']);
    expect(species.entries.find((e) => e.name === 'Choices')!.choices).toEqual(['Skill: Survival']);

    const feats = byTitle.get('Feats')!;
    const adept = feats.entries.find((e) => e.name === 'Metamagic Adept')!;
    expect(adept.choices).toEqual(['Extended Spell', 'Twinned Spell']);
    expect(adept.badges).toContain('Sorcery Points (Metamagic Adept): 2 / Long Rest');
    const expert = feats.entries.find((e) => e.key.startsWith('feat:skill-expert'))!;
    expect(expert.choices).toEqual(['+1 INT', 'Skill: Acrobatics', 'Expertise: Arcana']);
  });

  it('spell table: groups, slots, columns and item spells', () => {
    const groups = spellTable(ray.CHARACTER, derived, lookup);
    // CI has no book packs: those spells sit under "Not found".
    expect(groups.map((g) => g.label)).toEqual([
      'Not found (missing content)',
      'Cantrips (At Will)',
      '1st Level',
      '2nd Level',
      '3rd Level',
      '4th Level',
      '5th Level',
      '6th Level'
    ]);
    expect(groups.map((g) => g.slots?.max ?? null)).toEqual([null, null, 4, 3, 3, 3, 2, 1]);
    const all = groups.flatMap((g) => g.rows);
    // 34 known spells + Driftglobe's Light and Daylight.
    expect(all).toHaveLength(36);

    const fireBolt = all.find((r) => r.slug === 'fire-bolt')!;
    expect(fireBolt).toMatchObject({
      source: 'Wizard',
      saveAtk: '+9',
      time: '1A',
      range: '120 ft.',
      components: 'V,S',
      duration: 'Instantaneous',
      notes: 'V/S',
      prepared: null
    });
    const web = all.find((r) => r.slug === 'web')!;
    expect(web).toMatchObject({
      saveAtk: 'DEX 17',
      range: '60 ft./20 ft. Cube',
      components: 'V,S,M',
      duration: 'Concentration, up to 1 hour',
      notes: 'D: 1h, 20 ft. Cube, V/S/M',
      prepared: true
    });
    const steed = all.find((r) => r.slug === 'phantom-steed')!;
    expect(steed).toMatchObject({ ritual: true, time: '11m' });

    const itemSpells = all.filter((r) => r.source === 'Driftglobe');
    expect(itemSpells.map((r) => [r.name, r.level])).toEqual([
      ['Light', 0],
      ['Daylight', 3]
    ]);
    expect(itemSpells[1].notes.startsWith('1 Charge')).toBe(true);
    // Consumable scrolls stay out of the list.
    const scrolls = spellTable(
      {
        ...ray.CHARACTER,
        inventory: [{ contentKind: 'item', contentSlug: 'scroll', equipped: false, attuned: false }]
      },
      derived,
      (ref) =>
        ref.kind === 'item'
          ? {
              kind: 'item',
              slug: 'scroll',
              version: 1,
              source: 'test',
              name: 'Scroll',
              data: { itemType: 'scroll', activities: [{ id: 'c', type: 'cast-spell', spell: { slug: 'fire-bolt' } }] }
            }
          : lookup(ref)
    ).flatMap((g) => g.rows);
    expect(scrolls.filter((r) => r.source === 'Scroll')).toEqual([]);
  });

  it('spell formatting helpers', () => {
    expect(spellTimeLabel('action', true)).toBe('1A + 10m');
    expect(spellTimeLabel('bonus action', false)).toBe('1BA');
    expect(spellTimeLabel('reaction', false)).toBe('1R');
    expect(spellTimeLabel('10 minutes', false)).toBe('10m');
    expect(spellDurationLabels('1 round', false)).toEqual({ full: '1 round', short: '1Rnd' });
    expect(spellDurationLabels('concentration, up to 10 minutes', false)).toEqual({
      full: 'Concentration, up to 10 minutes',
      short: '10m'
    });
  });
});

describe('sheet-model: weapon notes, self-area ranges, feat spells', () => {
  it('weapon notes carry charges, hyphenated properties, range and cantrip riders', () => {
    const rows: Record<string, ContentRow> = {
      staff: {
        kind: 'item',
        slug: 'staff',
        version: 1,
        source: 't',
        name: 'Staff',
        data: { weaponType: 'simple-melee', properties: ['versatile'], mastery: 'topple' }
      },
      bow: {
        kind: 'item',
        slug: 'bow',
        version: 1,
        source: 't',
        name: 'Bow',
        data: { weaponType: 'martial-ranged', properties: ['ammunition', 'two-handed'], range: { normal: 150, long: 600 } }
      },
      shillelagh: {
        kind: 'spell',
        slug: 'shillelagh',
        version: 1,
        source: 't',
        name: 'Shillelagh',
        data: { level: 0, components: ['v', 's', 'm'], duration: '1 minute' }
      }
    };
    const attackRows = weaponAttackRows(
      {
        actions: [
          {
            id: 'item/staff/a',
            name: 'Staff Attack',
            type: 'attack',
            cost: 'action',
            sourceContent: { kind: 'item', slug: 'staff' },
            attackBonus: 10,
            damageRolls: [{ formula: '1d6+8', type: 'bludgeoning' }],
            cantripRiders: [
              {
                name: 'Booming Blade',
                damage: [
                  { formula: '2d8', type: 'thunder' },
                  { formula: '3d8', type: 'thunder' }
                ]
              }
            ]
          },
          {
            id: 'item/bow/a',
            name: 'Bow Attack',
            type: 'attack',
            cost: 'action',
            sourceContent: { kind: 'item', slug: 'bow' },
            attackBonus: 7,
            damageRolls: [{ formula: '1d8+3', type: 'piercing' }]
          },
          {
            id: 'spell/shillelagh/via/item/staff/a',
            name: 'Shillelagh Using Staff',
            type: 'attack',
            cost: 'action',
            sourceContent: { kind: 'spell', slug: 'shillelagh' },
            attackBonus: 10,
            damageRolls: [{ formula: '1d12+8', type: 'bludgeoning' }],
            viaWeapon: { slug: 'staff', name: 'Staff' }
          }
        ],
        resources: [
          { id: 'item/staff/charges', name: 'Charges', max: 6, used: 1, per: 'dawn', sourceContent: { kind: 'item', slug: 'staff' } }
        ]
      },
      (ref) => rows[ref.slug]
    );
    expect(attackRows.map((r) => [r.name, r.hit, r.damage, r.notes])).toEqual([
      ['Staff', '+10', '1d6+8 Bludgeoning', '5/6 Charges, Simple, Versatile, Topple, Booming Blade: 2d8 Thunder, 3d8 Thunder'],
      ['Bow', '+7', '1d8+3 Piercing', 'Martial, Ammunition, Two-Handed, Range (150/600)'],
      ['Shillelagh Using Staff', '+10', '1d12+8 Bludgeoning', 'D: 1m, V/S/M']
    ]);
  });

  it('self-centred areas read like D&D Beyond', () => {
    expect(spellRangeLabel({ value: 5, units: 'self (5 ft sphere)' })).toBe('Self/5 ft. Sphere');
    expect(spellRangeLabel({ value: 15, units: 'self (15 ft radius)' })).toBe('Self/15 ft.');
    expect(spellRangeLabel({ value: 60, units: 'self (60 ft cone)' })).toBe('Self/60 ft. Cone');
    expect(spellRangeLabel({ value: 0, units: 'self' })).toBe('Self');
  });

  it('feat-picked spells list under the feat, the level 1+ pick prepared', () => {
    const doc = {
      ...ray.CHARACTER,
      feats: [
        ...ray.CHARACTER.feats,
        { kind: 'feat', slug: 'test-initiate', version: 1, choices: { spell: { spells: ['guidance', 'healing-word'] } } }
      ]
    };
    const featLookup: typeof lookup = (ref) =>
      ref.kind === 'feat' && ref.slug === 'test-initiate'
        ? { kind: 'feat', slug: 'test-initiate', version: 1, source: 't', name: 'Test Initiate', data: {} }
        : lookup(ref);
    const picked = spellTable(doc, derived, featLookup)
      .flatMap((g) => g.rows)
      .filter((r) => r.source === 'Test Initiate');
    expect(picked.map((r) => [r.name, r.level, r.prepared])).toEqual([
      ['Guidance', 0, null],
      ['Healing Word', 1, true]
    ]);
  });
});
