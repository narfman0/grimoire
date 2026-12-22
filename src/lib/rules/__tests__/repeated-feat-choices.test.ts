// A feat taken twice is two `feats` entries with the same slug, each with
// its own picks. derive() matched picks by slug, so the second copy reused
// the first copy's choices: two Ability Score Improvements both bumped the
// first one's ability, two skill feats granted the first skill twice.
// Picks now follow the entry the active row was resolved from.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import * as zealot from './fixtures/half-orc-zealot-barbarian';
import type { ContentRow, CharacterDocument } from '../types';

let PACKS: Map<string, ContentRow>;
beforeAll(() => {
  PACKS = loadAllPacks();
});

const SKILLFUL: ContentRow = {
  kind: 'feat',
  slug: 'synthetic-skillful',
  version: 1,
  name: 'Synthetic Skillful',
  source: 'homebrew',
  data: {
    repeatable: true,
    choices: {
      asi: { bonus: 1, allowedAbilities: ['int', 'wis', 'cha'] },
      skillProficiency: { allowedSkills: ['arcana', 'history', 'religion'] }
    }
  }
};

const BUDGET: ContentRow = {
  kind: 'feat',
  slug: 'synthetic-asi',
  version: 1,
  name: 'Synthetic ASI',
  source: 'homebrew',
  data: { repeatable: true, asiBudget: 2 }
};

function lookup(ref: { kind: string; slug: string }) {
  for (const r of [SKILLFUL, BUDGET]) if (ref.kind === r.kind && ref.slug === r.slug) return r;
  return PACKS.get(`${ref.kind}/${ref.slug}`);
}

describe('a feat taken twice keeps each copy’s picks', () => {
  it('applies both copies’ scalar picks', () => {
    const character: CharacterDocument = {
      ...zealot.CHARACTER,
      feats: [
        { kind: 'feat', slug: SKILLFUL.slug, choices: { asi: { ability: 'int' }, skillProficiency: { skill: 'arcana' } } },
        { kind: 'feat', slug: SKILLFUL.slug, choices: { asi: { ability: 'cha' }, skillProficiency: { skill: 'history' } } }
      ]
    };
    const base = derive({ ...character, feats: [] }, lookup);
    const d = derive(character, lookup);
    expect(d.stats.abilities.int.score).toBe(base.stats.abilities.int.score + 1);
    expect(d.stats.abilities.cha.score).toBe(base.stats.abilities.cha.score + 1);
    expect(d.stats.skills.arcana.proficient).toBe(true);
    expect(d.stats.skills.history.proficient).toBe(true);
  });

  it('applies both copies’ asiBudget splits', () => {
    const character: CharacterDocument = {
      ...zealot.CHARACTER,
      feats: [
        { kind: 'feat', slug: BUDGET.slug, choices: { asis: [{ ability: 'wis', bonus: 2 }] } },
        { kind: 'feat', slug: BUDGET.slug, choices: { asis: [{ ability: 'int', bonus: 1 }, { ability: 'cha', bonus: 1 }] } }
      ]
    };
    const base = derive({ ...character, feats: [] }, lookup);
    const d = derive(character, lookup);
    expect(d.stats.abilities.wis.score).toBe(base.stats.abilities.wis.score + 2);
    expect(d.stats.abilities.int.score).toBe(base.stats.abilities.int.score + 1);
    expect(d.stats.abilities.cha.score).toBe(base.stats.abilities.cha.score + 1);
  });

  it('keeps a single copy’s modifier ids unchanged', () => {
    const character: CharacterDocument = {
      ...zealot.CHARACTER,
      feats: [{ kind: 'feat', slug: BUDGET.slug, choices: { asis: [{ ability: 'wis', bonus: 2 }] } }]
    };
    const d = derive(character, lookup);
    const sources = JSON.stringify(d.stats.abilities.wis);
    expect(sources).not.toContain('#2');
  });
});
