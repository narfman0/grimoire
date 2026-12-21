// "Once per active Rage" pools (2024 Fanatical Focus). A trigger limited
// `per: 'activation:<id>'` (or the older `per: 'rage-instance'`) used to be
// a resource no rest and no rage ever refilled. It now resets whenever the
// activation is switched on — on the sheet (toggleActivation) and through
// the vitals `activate` op — and the reroll grant's `bonus` resolves to the
// Rage Damage bonus.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { toggleActivation } from '../activations';
import { applyVitalsOps, vitalsLimitsFrom, vitalsOf } from '../vitals-ops';
import { perLabel } from '$lib/components/sheet/sheet-model';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const RAGE: ContentRow = {
  kind: 'feature',
  slug: 'test-rage',
  version: 1,
  name: 'Rage',
  source: 'test',
  data: {
    activations: [
      { id: 'rage', name: 'Rage', cost: 'bonus', condition: 'rage', uses: { max: 3, per: 'long-rest' } }
    ]
  }
};
const FOCUS: ContentRow = {
  kind: 'feature',
  slug: 'test-focus',
  version: 1,
  name: 'Focus',
  source: 'test',
  data: {
    triggers: [
      {
        kind: 'trigger',
        id: 'focus',
        name: 'Focus',
        on: ['save.fail'],
        grants: { type: 'force-reroll', bonus: 'rageDamage' },
        limit: { per: 'activation:rage', uses: 1 }
      },
      {
        kind: 'trigger',
        id: 'legacy',
        name: 'Legacy',
        on: ['save.fail'],
        grants: { type: 'force-reroll' },
        limit: { per: 'rage-instance', uses: 1 }
      }
    ]
  }
};
const CLASS: ContentRow = {
  kind: 'class',
  slug: 'barbarian',
  version: 1,
  name: 'Barbarian',
  source: 'test',
  data: { hitDie: 12, features: ['test-rage', 'test-focus'] }
};
const ROWS = new Map([RAGE, FOCUS, CLASS].map((r) => [`${r.kind}/${r.slug}`, r]));
const lookup: ContentLookup = (ref) => ROWS.get(`${ref.kind}/${ref.slug}`);

const FOCUS_KEY = 'trigger/test-focus/focus';
const LEGACY_KEY = 'trigger/test-focus/legacy';

function doc(patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'scoped-pools',
    name: 'Zealot',
    classes: [{ slug: 'barbarian', level: 9, hpRolledPerLevel: [12, 7, 7, 7, 7, 7, 7, 7, 7] }],
    species: { kind: 'species', slug: 'none' },
    feats: [],
    abilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 80,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    resourcesSpent: { [FOCUS_KEY]: 1, [LEGACY_KEY]: 1 },
    activations: { rage: { active: false, usesRemaining: 2 } },
    ...patch
  };
}

describe('once-per-activation pools', () => {
  it('links both spellings to the rage activation and resolves the reroll bonus', () => {
    const d = derive(doc(), lookup);
    expect(d.availableActivations.find((a) => a.id === 'rage')?.resetsResources).toEqual([FOCUS_KEY, LEGACY_KEY]);
    expect(d.triggers.find((t) => t.id === 'focus')?.grants).toEqual({ type: 'force-reroll', bonus: 3 });
    expect(perLabel('activation:rage')).toBe('Rage');
    expect(perLabel('rage-instance')).toBe('Rage');
  });

  it('toggleActivation refills them when Rage starts, not when it ends', () => {
    const character = doc();
    const available = derive(character, lookup).availableActivations;
    const on = toggleActivation(character, available, 'rage', true);
    expect(on.character.resourcesSpent).toEqual({});
    expect(on.character.activations?.rage).toMatchObject({ active: true, usesRemaining: 1 });
    const spentAgain = { ...on.character, resourcesSpent: { [FOCUS_KEY]: 1 } };
    const off = toggleActivation(spentAgain, available, 'rage', false);
    expect(off.character.resourcesSpent).toEqual({ [FOCUS_KEY]: 1 });
  });

  it('the vitals activate op refills them too, and undo puts the spend back', () => {
    const character = doc();
    const limits = vitalsLimitsFrom(character, derive(character, lookup));
    expect(limits.activations?.rage.resetsResources).toEqual([FOCUS_KEY, LEGACY_KEY]);
    const r = applyVitalsOps(vitalsOf(character as unknown as Record<string, unknown>), limits, [
      { op: 'activate', id: 'rage', on: true, spendUse: true }
    ]);
    expect(r.state.resourcesSpent).toEqual({});
    expect(r.state.activations.rage).toEqual({ active: true, usesRemaining: 1 });
    const back = applyVitalsOps(r.state, limits, r.undo);
    expect(back.state.resourcesSpent).toEqual({ [FOCUS_KEY]: 1, [LEGACY_KEY]: 1 });
    expect(back.state.activations.rage).toEqual({ active: false, usesRemaining: 2 });
  });
});
