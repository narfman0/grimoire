// SRD 5.2 Fighter rows: regressions found bringing Dratheous (Fighter 12)
// to D&D Beyond parity.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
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
