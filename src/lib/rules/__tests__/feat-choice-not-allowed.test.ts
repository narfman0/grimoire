// A feat choice whose recorded pick falls outside the row's allowed list
// was dropped silently: 2024 Great Weapon Master is Strength-only, so a
// document that recorded `asi.ability: 'dex'` simply lost the +1. derive()
// now warns.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument } from '../types';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));

describe('feat choice outside allowedAbilities', () => {
  it('warns and applies nothing', () => {
    const doc: CharacterDocument = {
      ...ogila.CHARACTER,
      feats: ogila.CHARACTER.feats.map((f) =>
        f.slug === 'great-weapon-master' ? { ...f, choices: { asi: { ability: 'dex' } } } : f
      )
    };
    const d = derive(doc, lookup);
    expect(d.stats.abilities.dex.score).toBe(18); // no +1 from GWM
    expect(d.validations.filter((v) => v.code === 'choice-not-allowed').map((v) => v.message)).toEqual([
      "Great Weapon Master: recorded asi pick 'dex' is not one of str; it has no effect."
    ]);
  });

  it('is quiet for Ogila as recorded', () => {
    expect(derive(ogila.CHARACTER, lookup).validations.filter((v) => v.code === 'choice-not-allowed')).toEqual([]);
  });
});
