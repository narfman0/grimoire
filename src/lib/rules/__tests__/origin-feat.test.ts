// A 2024 background grants an origin feat. The document records which one
// on `background.choices.originFeat` (grimoire's background picker writes
// the background's default); it applies from there, once — listing it in
// `feats` as well doesn't double-count it — and the sheet's Feats section
// shows it. It is never inferred from the background row: characters built
// in D&D Beyond (Lando, Mclusky: Charlatan without Skilled) list their real
// feats, and an inferred Skilled put them over budget.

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
const SKILLED: ContentRow = {
  kind: 'feat',
  slug: 'skilled',
  version: 1,
  name: 'Skilled',
  source: 'test',
  data: { category: 'origin' }
};
const ROWS = new Map([TOUGH, SKILLED, BACKGROUND, ORPHAN].map((r) => [`${r.kind}/${r.slug}`, r]));
const lookup: ContentLookup = (ref) => ROWS.get(`${ref.kind}/${ref.slug}`);

function doc(patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'origin-feat',
    name: 'Origin',
    classes: [{ slug: 'test-class', level: 5, hpRolledPerLevel: [10, 6, 6, 6, 6] }],
    species: { kind: 'species', slug: 'test-species' },
    background: { kind: 'background', slug: 'test-spacer', choices: { originFeat: 'tough' } },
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
  it('does not infer the origin feat from the background row', () => {
    // A D&D Beyond import: the background is recorded, its feats are not.
    const imported = doc({ background: { kind: 'background', slug: 'test-spacer' } });
    expect(derive(imported, lookup).stats.hp.max).toBe(34);
    expect(claimedFeatCount(imported, lookup)).toBe(0);
    const feats = featuresAndTraits(imported, derive(imported, lookup), lookup).find((s) => s.key === 'feats')!;
    expect(feats.entries).toEqual([]);
  });

  it("applies nothing when the origin feat is recorded as 'none'", () => {
    const none = doc({ background: { kind: 'background', slug: 'test-spacer', choices: { originFeat: 'none' } } });
    expect(derive(none, lookup).stats.hp.max).toBe(34);
    expect(claimedFeatCount(none, lookup)).toBe(0);
  });

  it('applies a substituted origin feat instead of the default', () => {
    const swapped = doc({ background: { kind: 'background', slug: 'test-spacer', choices: { originFeat: 'skilled' } } });
    expect(derive(swapped, lookup).stats.hp.max).toBe(34);
    const feats = featuresAndTraits(swapped, derive(swapped, lookup), lookup).find((s) => s.key === 'feats')!;
    expect(feats.entries.map((e) => e.name)).toEqual(['Skilled']);
  });

  it('applies the recorded origin feat without a feats entry', () => {
    // 10 + 4 × 6 = 34, + Tough 2 × 5 = 44
    expect(derive(doc(), lookup).stats.hp.max).toBe(44);
  });

  it('does not double-count it when the document also lists it', () => {
    const listed = doc({ feats: [{ kind: 'feat', slug: 'tough' }] });
    expect(derive(listed, lookup).stats.hp.max).toBe(44);
  });

  it('skips an origin feat whose row does not resolve, without a warning', () => {
    const d = derive(doc({ background: { kind: 'background', slug: 'test-orphan', choices: { originFeat: 'no-such-feat' } } }), lookup);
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
    expect(claimedFeatCount(doc({ background: { kind: 'background', slug: 'test-orphan', choices: { originFeat: 'no-such-feat' } } }), lookup)).toBe(0);
  });

  it('gives a feat taken twice distinct sheet keys', () => {
    // Freya (bard 11) lists Ability Score Improvement twice; duplicate
    // {#each} keys threw each_key_duplicate and left her sheet blank.
    const asi = { kind: 'feat' as const, slug: 'ability-score-improvement' };
    const twice = doc({ feats: [asi, asi] });
    const sections = featuresAndTraits(twice, derive(twice, lookup), lookup);
    const feats = sections.find((s) => s.key === 'feats')!;
    expect(feats.entries).toHaveLength(3);
    for (const s of sections) expect(new Set(s.entries.map((e) => e.key)).size).toBe(s.entries.length);
  });
});
