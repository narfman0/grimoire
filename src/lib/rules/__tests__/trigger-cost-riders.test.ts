// Triggers without an authored cost were listed as Reactions: Shield Bash
// and Mage Slayer's concentration breaker (authored `cost: 'special'`),
// Eldritch Strike, Hill's Tumble, and Resourceful's rest refresh. They are
// riders on something already done, so they cost nothing of their own —
// 'special' maps to the free group and the rest author `cost: 'free'`.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { actionsByEconomy } from '$lib/components/sheet/sheet-model';
import { loadAllPacks } from './setup/load-packs';
import * as eldritch from './fixtures/goliath-eldritch-knight-fighter';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks();

describe('rider triggers are not Reactions', () => {
  it('Dratheous: Shield Bash, Mage Slayer, Eldritch Strike, Hill’s Tumble are free', () => {
    const lookup = eldritch.makeLookup(PACKS);
    const d = derive(eldritch.CHARACTER, lookup);
    const cost = (id: string) => d.triggers.find((t) => t.id === id)?.cost;
    for (const id of ['shield-bash', 'mage-slayer-concentration-breaker', 'eldritch-strike', 'giant-ancestry-hill']) {
      expect([id, cost(id)]).toEqual([id, 'free']);
    }
    const econ = actionsByEconomy(d);
    const reactions = econ.reaction.map((e) => e.name);
    expect(reactions).not.toContain('Eldritch Strike');
    expect(reactions.some((n) => n.startsWith('Hill'))).toBe(false);
  });

  it('Resourceful (2024 human) refreshes inspiration for free', () => {
    const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);
    const human: CharacterDocument = {
      ...eldritch.CHARACTER,
      species: { kind: 'species', slug: 'human', version: 1 }
    };
    expect(derive(human, lookup).triggers.find((t) => t.id === 'resourceful-inspiration')?.cost).toBe('free');
  });
});
