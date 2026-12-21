// Ending an activation clears its condition when that condition was also
// ticked by hand (Rage + a checked `rage`). Damage to 0 HP already did
// this; turning on Incapacitated and the Deactivate button / the
// `activate` op left `rage` on, so Rage's benefits outlived Rage.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import {
  applyAutoCancelOnStateChange,
  dropEndedActivationConditions,
  toggleActivation
} from '../activations';
import { applyVitalsOps, vitalsDiffOps, vitalsLimitsFrom, vitalsOf } from '../vitals-ops';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument } from '../types';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));
const raging = (): CharacterDocument => ({
  ...structuredClone(ogila.CHARACTER),
  conditions: ['rage'],
  activations: { rage: { active: true, usesRemaining: 4 } }
});

describe('an ended activation takes its hand-ticked condition with it', () => {
  it('turning on Incapacitated (the sheet’s toggleCondition path)', () => {
    const d = raging();
    const derived = derive(d, lookup);
    const before = d.activations;
    d.conditions.push('incapacitated');
    const cancelled = applyAutoCancelOnStateChange(d, derived.availableActivations, derived.equipped);
    d.activations = cancelled.activations;
    dropEndedActivationConditions(d, before, derived.availableActivations);
    expect(d.activations!.rage.active).toBe(false);
    expect(d.conditions).toEqual(['incapacitated']);
  });

  it('the Deactivate button (toggleActivation)', () => {
    const d = raging();
    const derived = derive(d, lookup);
    const before = d.activations;
    d.activations = toggleActivation(d, derived.availableActivations, 'rage', false).character.activations;
    dropEndedActivationConditions(d, before, derived.availableActivations);
    expect(d.conditions).toEqual([]);
  });

  it('the activate op (sheet Deactivate and party view End Rage)', () => {
    const d = raging();
    const derived = derive(d, lookup);
    const out = applyVitalsOps(vitalsOf(d as unknown as Record<string, unknown>), vitalsLimitsFrom(d, derived), [
      { op: 'activate', id: 'rage', on: false }
    ]);
    expect(out.state.activations.rage?.active ?? false).toBe(false);
    expect(out.state.conditions).toEqual([]);
    // Undo brings both back.
    const undone = applyVitalsOps(out.state, vitalsLimitsFrom(d, derived), out.undo);
    expect(undone.state.activations.rage?.active).toBe(true);
    expect(undone.state.conditions).toEqual(['rage']);
  });

  it('a diffed batch (Incapacitated ticked on the sheet) ends both on the server', () => {
    const d = raging();
    const derived = derive(d, lookup);
    const limits = vitalsLimitsFrom(d, derived);
    const after = structuredClone(d);
    const before = after.activations;
    after.conditions.push('incapacitated');
    after.activations = applyAutoCancelOnStateChange(after, derived.availableActivations, derived.equipped).activations;
    dropEndedActivationConditions(after, before, derived.availableActivations);
    const ops = vitalsDiffOps(vitalsOf(d as unknown as Record<string, unknown>), vitalsOf(after as unknown as Record<string, unknown>), limits);
    const out = applyVitalsOps(vitalsOf(d as unknown as Record<string, unknown>), limits, ops);
    expect(out.state.conditions).toEqual(['incapacitated']);
    expect(out.state.activations.rage?.active ?? false).toBe(false);
  });
});
