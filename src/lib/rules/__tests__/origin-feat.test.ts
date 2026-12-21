// A 2024 background grants its origin feat (`data.originFeat`). derive()
// used to ignore it, so Wildspacer's Tough had to be added to `feats` by
// hand. It now applies from the background, once — listing it as well
// doesn't double-count it — and the sheet's Feats section shows it.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { claimedFeatCount, featuresAndTraits } from '$lib/components/sheet/sheet-model';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const TOUGH: ContentRow = {
  kind: 'feat',
  slug: 'tough',
  version: 1,
  name: 'Tough',
  source: 'test',
  data: {
    category: 'origin',
    modifiers: [{ kind: 'stat-modifier', target: 'hp.max', mode: 'ADD', value: { sum: ['totalLevel', 'totalLevel'] } }]
  }
};
const BACKGROUND: ContentRow = {
  kind: 'background',
  slug: 'test-spacer',
  version: 1,
  name: 'Spacer',
  source: 'test',
  data: { abilityChoices: ['str', 'dex', 'con'], originFeat: 'tough' }
};
const ORPHAN: ContentRow = {
  ...BACKGROUND,
  slug: 'test-orphan',
  data: { originFeat: 'no-such-feat' }
};
const ROWS = new Map([TOUGH, BACKGROUND, ORPHAN].map((r) => [`${r.kind}/${r.slug}`, r]));
const lookup: ContentLookup = (ref) => ROWS.get(`${ref.kind}/${ref.slug}`);

function doc(patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'origin-feat',
    name: 'Origin',
    classes: [{ slug: 'test-class', level: 5, hpRolledPerLevel: [10, 6, 6, 6, 6] }],
    species: { kind: 'species', slug: 'test-species' },
    background: { kind: 'background', slug: 'test-spacer' },
    feats: [],
    abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 1,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...patch
  };
}

describe('background origin feat', () => {
  it('applies the origin feat without a feats entry', () => {
    // 10 + 4 × 6 = 34, + Tough 2 × 5 = 44
    expect(derive(doc(), lookup).stats.hp.max).toBe(44);
  });

  it('does not double-count it when the document also lists it', () => {
    const listed = doc({ feats: [{ kind: 'feat', slug: 'tough' }] });
    expect(derive(listed, lookup).stats.hp.max).toBe(44);
  });

  it('skips an origin feat whose row does not resolve, without a warning', () => {
    const d = derive(doc({ background: { kind: 'background', slug: 'test-orphan' } }), lookup);
    expect(d.stats.hp.max).toBe(34);
    expect(d.validations.filter((v) => v.code === 'content-missing' && v.message.includes('no-such-feat'))).toEqual([]);
  });

  it('lists the origin feat in the sheet Feats section, once', () => {
    for (const character of [doc(), doc({ feats: [{ kind: 'feat', slug: 'tough' }] })]) {
      const d = derive(character, lookup);
      const feats = featuresAndTraits(character, d, lookup).find((s) => s.key === 'feats')!;
      expect(feats.entries.map((e) => e.name)).toEqual(['Tough']);
    }
  });

  it('counts the origin feat against the feat budget once', () => {
    // The sheet's "N / M expected" counter used doc.feats.length, so a
    // background-granted Tough left a phantom free slot.
    expect(claimedFeatCount(doc(), lookup)).toBe(1);
    expect(claimedFeatCount(doc({ feats: [{ kind: 'feat', slug: 'tough' }] }), lookup)).toBe(1);
    expect(claimedFeatCount(doc({ background: { kind: 'background', slug: 'test-orphan' } }), lookup)).toBe(0);
  });
});
