// Damage to 0 HP through vitals ops (the party table) used to leave a
// raging character conscious and raging, and never offered Relentless
// Endurance / Relentless Rage. The damage / setHp ops now knock out like
// the sheet (Unconscious, Rage ends with its condition), and the limits
// carry the zero-HP savers the party card offers before sending the hit.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { applyVitalsOps, vitalsLimitsFrom, vitalsOf, zeroHpSaverChoices } from '../vitals-ops';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument } from '../types';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));
const doc = (patch: Partial<CharacterDocument> = {}): CharacterDocument => ({
  ...structuredClone(ogila.CHARACTER),
  currentHp: 10,
  activations: { rage: { active: true, usesRemaining: 4 } },
  ...patch
});
const run = (d: CharacterDocument, ops: Parameters<typeof applyVitalsOps>[2]) => {
  const limits = vitalsLimitsFrom(d, derive(d, lookup));
  return { limits, out: applyVitalsOps(vitalsOf(d as unknown as Record<string, unknown>), limits, ops) };
};

describe('vitals ops: dropping to 0 HP', () => {
  it('adds Unconscious and ends Rage (and a hand-ticked rage)', () => {
    const { limits, out } = run(doc({ conditions: ['rage'] }), [{ op: 'damage', amount: 30 }]);
    expect(out.state.currentHp).toBe(0);
    expect(out.state.conditions).toEqual(['unconscious']);
    expect(out.state.activations.rage?.active ?? false).toBe(false);
    // Undo puts everything back.
    const undone = applyVitalsOps(out.state, limits, out.undo);
    expect(undone.state.currentHp).toBe(10);
    expect(undone.state.conditions).toEqual(['rage']);
    expect(undone.state.activations.rage?.active).toBe(true);
  });

  it('a hit that leaves HP above 0 knocks nothing out', () => {
    const { out } = run(doc(), [{ op: 'damage', amount: 5 }]);
    expect(out.state.conditions).toEqual([]);
    expect(out.state.activations.rage?.active).toBe(true);
  });

  it('setting HP to 0 knocks out too', () => {
    const { out } = run(doc(), [{ op: 'setHp', value: 0, expected: 10 }]);
    expect(out.state.conditions).toContain('unconscious');
    expect(out.state.activations.rage?.active ?? false).toBe(false);
  });

  it('offers Relentless Endurance always and Relentless Rage while raging, then takes it', () => {
    const raging = doc();
    const { limits } = run(raging, []);
    const v = vitalsOf(raging as unknown as Record<string, unknown>);
    const names = (s: typeof v) => zeroHpSaverChoices(s, limits, 30).map((c) => c.saver.name);
    expect(names(v)).toEqual(['Relentless Endurance', 'Relentless Rage']);
    expect(zeroHpSaverChoices(v, limits, 5)).toEqual([]); // doesn't drop to 0
    const calm = { ...v, activations: {} };
    expect(names(calm)).toEqual(['Relentless Endurance']);

    const rr = zeroHpSaverChoices(v, limits, 30).find((c) => c.saver.name === 'Relentless Rage')!;
    expect(rr.saver).toMatchObject({ setHpTo: 24, save: { ability: 'con', dc: 10 } });
    const out = applyVitalsOps(v, limits, rr.ops);
    expect(out.state.currentHp).toBe(24);
    expect(out.state.activations.rage?.active).toBe(true);
    expect(out.state.conditions).toEqual([]);

    // Relentless Endurance's use spent → no longer offered.
    const re = zeroHpSaverChoices(v, limits, 30).find((c) => c.saver.name === 'Relentless Endurance')!;
    const after = applyVitalsOps(v, limits, re.ops).state;
    expect(after.currentHp).toBe(1);
    expect(names(after)).toEqual(['Relentless Rage']);
  });
});
