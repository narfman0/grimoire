// A class may list one feature at several levels (SRD Paladin lists Channel
// Oath at 2 and 9; its uses scale by table). derive() applies it once, and
// the sheet's action list keys stay unique: Kael (paladin 11) got the Channel
// Oath action twice, Svelte threw each_key_duplicate and the sheet was blank.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { actionsByEconomy } from '$lib/components/sheet/sheet-model';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const CLASS: ContentRow = {
  kind: 'class',
  slug: 'test-paladin',
  version: 1,
  name: 'Test Paladin',
  source: 'test',
  data: {
    hitDie: 10,
    features: [
      { level: 2, slug: 'test-channel' },
      { level: 9, slug: 'test-channel' }
    ]
  }
};
const CHANNEL: ContentRow = {
  kind: 'feature',
  slug: 'test-channel',
  version: 1,
  name: 'Test Channel',
  source: 'test',
  data: {
    modifiers: [{ kind: 'stat-modifier', target: 'speed.walk', mode: 'ADD', value: 5 }],
    activities: [{ id: 'test-channel', type: 'utility', name: 'Test Channel', cost: 'action', uses: { max: 2, per: 'short-rest' } }]
  }
};
const ROWS = new Map([CLASS, CHANNEL].map((r) => [`${r.kind}/${r.slug}`, r]));
const lookup: ContentLookup = (ref) => ROWS.get(`${ref.kind}/${ref.slug}`);

const doc: CharacterDocument = {
  id: 'repeated-feature',
  name: 'Repeat',
  classes: [{ slug: 'test-paladin', level: 11, hpRolledPerLevel: [10, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6] }],
  species: { kind: 'species', slug: 'test-species' },
  feats: [],
  abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  proficienciesChosen: { skills: [] },
  inventory: [],
  spells: { known: [], prepared: [] },
  currentHp: 1,
  tempHp: 0,
  hitDiceSpent: {},
  conditions: [],
  modifierToggles: {}
};

describe('a class feature listed at two levels', () => {
  const d = derive(doc, lookup);

  it('yields its action once', () => {
    expect(d.actions.filter((a) => a.id.includes('test-channel'))).toHaveLength(1);
  });

  it('applies its modifiers once', () => {
    const base = derive({ ...doc, classes: [{ ...doc.classes[0], level: 1, hpRolledPerLevel: [10] }] }, lookup);
    expect(d.stats.speeds.walk - base.stats.speeds.walk).toBe(5);
  });

  it('gives the sheet action list unique keys', () => {
    const groups = actionsByEconomy({ ...d, actions: [...d.actions, ...d.actions] });
    const keys = Object.values(groups).flat().map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
