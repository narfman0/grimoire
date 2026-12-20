// SRD 5.2 Goliath regressions found bringing Dratheous (Goliath Fighter 12)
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

function goliath(level: number, over: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: `srd-goliath-${level}`,
    name: 'Goliath',
    classes: [{ slug: 'fighter', level, hpRolledPerLevel: [10, ...Array(level - 1).fill(6)] }],
    species: { kind: 'species', slug: 'goliath' },
    feats: [],
    abilityScores: { str: 17, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
    proficienciesChosen: { skills: ['athletics', 'perception'] },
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

describe('Goliath Large Form', () => {
  // Regression: Large Form was a counted activity whose speed / Strength
  // check grants sat in an unread `effect` block, so turning it on did
  // nothing. It is now an activation gating the large-form condition.
  it('is a 1 / Long Rest bonus-action activation from level 5', () => {
    expect(derive(goliath(4), lookup).availableActivations.find((a) => a.id === 'large-form')).toBeUndefined();
    const act = derive(goliath(5), lookup).availableActivations.find((a) => a.id === 'large-form');
    expect(act).toMatchObject({ cost: 'bonus', usesMax: 1 });
  });

  it('adds 10 ft. of walking speed and Advantage on Strength checks while active', () => {
    const off = derive(goliath(5), lookup);
    expect(off.stats.speeds.walk).toBe(35);
    expect(off.stats.skills.athletics.advantage).toBeFalsy();
    const on = derive(goliath(5, { activations: { 'large-form': { active: true } } }), lookup);
    expect(on.stats.speeds.walk).toBe(45);
    expect(on.stats.skills.athletics.advantage).toBe(true);
  });
});
