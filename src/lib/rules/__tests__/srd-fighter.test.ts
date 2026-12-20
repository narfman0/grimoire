// SRD 5.2 Fighter rows: regressions found bringing Dratheous (Fighter 12)
// to D&D Beyond parity.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import { refreshSpentResourcesOnRest } from '../rest';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

let PACKS: Map<string, ContentRow>;
let lookup: ContentLookup;

beforeAll(() => {
  PACKS = loadAllPacks();
  lookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);
});

function fighter(level: number, over: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: `srd-fighter-${level}`,
    name: 'Fighter',
    classes: [{ slug: 'fighter', level, hpRolledPerLevel: [10, ...Array(level - 1).fill(6)] }],
    species: { kind: 'species', slug: 'human' },
    feats: [],
    abilityScores: { str: 16, dex: 12, con: 14, int: 14, wis: 10, cha: 8 },
    proficienciesChosen: { skills: ['athletics', 'perception'] },
    inventory: [{ contentKind: 'item', contentSlug: 'longsword', version: 1, equipped: true, attuned: false }],
    spells: { known: [], prepared: [] },
    currentHp: 10,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    featureChoices: { 'fighting-style-fighter': { feature: { feature: 'fighting-style-dueling' } } },
    ...over
  };
}

describe('Fighting Style: Dueling', () => {
  // Regression: the predicate only checked `attack.range: melee`, so the
  // +2 landed on melee *spell* attacks too (Dratheous's Booming Blade
  // showed 1d8+2 thunder).
  it('adds +2 to melee weapon attacks but not to melee spell attacks', () => {
    const d = derive(
      fighter(3, {
        classes: [
          { slug: 'fighter', level: 3, hpRolledPerLevel: [10, 6, 6] },
          { slug: 'wizard', level: 1, hpRolledPerLevel: [4] }
        ],
        spells: { known: [{ kind: 'spell', slug: 'shocking-grasp', version: 1 }], prepared: ['shocking-grasp'] }
      }),
      lookup
    );
    const sword = d.actions.find((a) => a.sourceContent.slug === 'longsword')!;
    expect(sword.damageRolls?.[0].formula).toBe('1d8+5'); // STR +3, Dueling +2
    const grasp = d.actions.find((a) => a.sourceContent.slug === 'shocking-grasp')!;
    expect(grasp.damageRolls?.every((r) => !/\+2$/.test(r.formula))).toBe(true);
  });

  it('the SRD Dueling feat skips melee spell attacks too', () => {
    const row = PACKS.get('feat/fighting-style-dueling')!;
    const mod = (row.data.modifiers as Array<{ appliesTo: { predicates: unknown[] } }>)[0];
    expect(mod.appliesTo.predicates).toContainEqual({ 'attack.classification': 'weapon' });
  });
});

describe('Second Wind', () => {
  // Regressions: `scaling.addBonus` was never read, so the heal was a bare
  // 1d10 (PDF: 1d10+12 at Fighter 12); and the pool was `per: short-rest`,
  // so a Short Rest gave every use back instead of one (2024 RAW, PDF
  // "4 / Long Rest").
  it('heals 1d10 + Fighter level', () => {
    const sw = derive(fighter(12), lookup).actions.find((a) => a.id === 'feature/second-wind/second-wind')!;
    expect(sw.damageRolls).toEqual([{ formula: '1d10+12', type: 'healing' }]);
  });

  it('is a Long Rest pool that regains one use per Short Rest', () => {
    const d = derive(fighter(12), lookup);
    const pool = d.resources.find((r) => r.id === 'feature/second-wind/second-wind')!;
    expect(pool).toMatchObject({ max: 4, per: 'long-rest', shortRestRecovery: 1 });
    const spent = { 'feature/second-wind/second-wind': 3 };
    expect(refreshSpentResourcesOnRest(spent, d.resources, 'short-rest')).toEqual({
      'feature/second-wind/second-wind': 2
    });
    expect(refreshSpentResourcesOnRest(spent, d.resources, 'long-rest')).toEqual({
      'feature/second-wind/second-wind': 0
    });
  });

  // Regression: Tactical Mind had its own PB / long rest pool, but it spends
  // Second Wind uses (D&D Beyond: "Special", no counter).
  it('Tactical Mind spends Second Wind instead of a pool of its own', () => {
    const d = derive(fighter(12), lookup);
    expect(d.resources.find((r) => r.sourceContent.slug === 'tactical-mind')).toBeUndefined();
    expect(d.actions.find((a) => a.id === 'feature/tactical-mind/tactical-mind')?.cost).toBe('special');
  });
});

describe('Fighter features past level 5', () => {
  // Regression: the SRD Fighter row stopped at Extra Attack, so Tactical
  // Shift, Indomitable, Tactical Master and Studied Attacks never existed.
  it('Indomitable: 1 / Long Rest from 9, 2 from 13, 3 from 17', () => {
    const uses = (level: number) =>
      derive(fighter(level), lookup).resources.find((r) => r.id === 'feature/indomitable/indomitable');
    expect(uses(8)).toBeUndefined();
    expect(uses(9)).toMatchObject({ max: 1, per: 'long-rest' });
    expect(uses(12)).toMatchObject({ max: 1, per: 'long-rest' });
    expect(uses(13)).toMatchObject({ max: 2 });
    expect(uses(17)).toMatchObject({ max: 3 });
    // A Special use, not a reaction: no trigger (triggers default to a
    // Reaction on the sheet), just the counted activity.
    const d = derive(fighter(12), lookup);
    expect(d.triggers.filter((t) => t.sourceContent.slug === 'indomitable')).toEqual([]);
    expect(d.actions.find((a) => a.id === 'feature/indomitable/indomitable')?.cost).toBe('special');
  });

  it('lists Tactical Shift at 5, Tactical Master at 9, Studied Attacks at 13', () => {
    const fighterRow = PACKS.get('class/fighter')!;
    const at = (slug: string) =>
      (fighterRow.data.features as Array<{ level: number; slug: string }>).find((f) => f.slug === slug)?.level;
    expect(at('tactical-shift')).toBe(5);
    expect(at('indomitable')).toBe(9);
    expect(at('tactical-master')).toBe(9);
    expect(at('studied-attacks')).toBe(13);
    const shiftAt = (level: number) =>
      derive(fighter(level), lookup).actions.some((a) => a.sourceContent.slug === 'tactical-shift');
    expect(shiftAt(4)).toBe(false);
    expect(shiftAt(5)).toBe(true);
    for (const slug of ['tactical-master', 'studied-attacks']) expect(PACKS.get(`feature/${slug}`)).toBeDefined();
  });
});
