// A trigger's action economy comes from its authored `cost` or its
// grant's `cost`. derive() never copied either onto the trigger, so the
// sheet listed every trigger as a Reaction — Great Weapon Master's Hew (a
// Bonus Action attack), Relentless Rage and Relentless Endurance (no action
// at all) included.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { actionsByEconomy } from '$lib/components/sheet/sheet-model';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

const DOC: CharacterDocument = {
  id: 'trigger-cost',
  name: 'Orc Barbarian',
  classes: [{ slug: 'barbarian', level: 11, hpRolledPerLevel: [12, ...Array(10).fill(7)] }],
  species: { kind: 'species', slug: 'orc', version: 1 },
  feats: [
    { kind: 'feat', slug: 'great-weapon-master', choices: { asi: { ability: 'str' } } },
    { kind: 'feat', slug: 'polearm-master', choices: { asi: { ability: 'str' } } }
  ],
  abilityScores: { str: 18, dex: 14, con: 14, int: 8, wis: 10, cha: 10 },
  proficienciesChosen: { skills: [] },
  inventory: [],
  spells: { known: [], prepared: [] },
  currentHp: 100,
  tempHp: 0,
  hitDiceSpent: {},
  conditions: [],
  modifierToggles: {}
};

describe('trigger action economy', () => {
  it('carries the authored cost onto the derived trigger', () => {
    const d = derive(DOC, lookup);
    const cost = (id: string) => d.triggers.find((t) => t.id === id)?.cost;
    expect(cost('gwm-hew')).toBe('bonus');
    expect(cost('relentless-rage-save')).toBe('free');
    expect(cost('relentless-endurance')).toBe('free');
    expect(cost('pam-reactive-strike')).toBe('reaction');
  });

  it('buckets them by that cost on the sheet', () => {
    const econ = actionsByEconomy(derive(DOC, lookup));
    const names = (g: keyof typeof econ) => econ[g].map((e) => e.name);
    expect(names('bonus')).toContain('Hew');
    expect(names('reaction')).toContain('Reactive Strike');
    expect(names('reaction')).not.toContain('Hew');
    expect(names('other')).toEqual(expect.arrayContaining(['Relentless Rage', 'Relentless Endurance']));
  });
});
