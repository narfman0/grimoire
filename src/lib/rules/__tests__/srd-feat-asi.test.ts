// SRD 5.2 general feats: the +1 ability increase. Found bringing Dratheous
// (Polearm Master, Fighter 12) to D&D Beyond parity.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

let PACKS: Map<string, ContentRow>;
let lookup: ContentLookup;

beforeAll(() => {
  // Prod resolution: the SRD Polearm Master, not the synthetic extras row.
  PACKS = loadAllPacks({ srdWins: true });
  lookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);
});

function fighter(level: number, over: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: `srd-feat-asi-${level}`,
    name: 'Goliath',
    classes: [{ slug: 'fighter', level, hpRolledPerLevel: [10, ...Array(level - 1).fill(6)] }],
    species: { kind: 'species', slug: 'human' },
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

describe('SRD general feats: +1 ability increase', () => {
  // Regression: 2024 general feats and epic boons declared the increase as
  // `abilityChoices`, which nothing reads, so Polearm Master & co. never
  // raised a score. They now carry the `choices.asi` slot.
  it('Polearm Master raises the chosen ability by 1', () => {
    const d = derive(
      fighter(4, { feats: [{ kind: 'feat', slug: 'polearm-master', version: 1, choices: { asi: { ability: 'str' } } }] }),
      lookup
    );
    expect(d.stats.abilities.str.score).toBe(18);
  });

  it('every general feat / epic boon with abilityChoices declares the asi slot', () => {
    const missing = [...PACKS.values()]
      .filter((r) => r.kind === 'feat' && r.source === 'srd-5.2')
      .filter((r) => Array.isArray(r.data.abilityChoices) && r.data.asiBudget == null)
      .filter((r) => r.data.category === 'general' || r.data.category === 'epic-boon')
      .filter((r) => !(r.data.choices as Record<string, unknown> | undefined)?.asi)
      .map((r) => r.slug);
    expect(missing).toEqual([]);
  });
});
