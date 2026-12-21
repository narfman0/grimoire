// Wording on and around Rage: the Resources panel read "activation:rage",
// the Rage row hid its one-use-per-Short-Rest refill, the party view's
// "Rage on" didn't say it restored Fanatical Focus, Rage was missing from
// the planner's bonus actions, and the /sheet preview tabs were hard-coded.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { actionsByEconomy, activationPlanChoices, resourcePerLabel } from '$lib/components/sheet/sheet-model';
import { applyVitalsOps, vitalsLimitsFrom, vitalsOf } from '../vitals-ops';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import { PARTY } from '$lib/fixtures/party';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));

describe('Rage wording', () => {
  it('once-per-Rage pools read "per Rage"', () => {
    expect(resourcePerLabel('activation:rage')).toBe('per Rage');
    expect(resourcePerLabel('rage-instance')).toBe('per Rage');
    expect(resourcePerLabel('long-rest')).toBe('Long Rest');
  });

  it('the Rage row mentions its Short Rest refill', () => {
    const econ = actionsByEconomy(derive(ogila.CHARACTER, lookup));
    expect(econ.bonus.find((e) => e.name === 'Rage')?.uses).toBe('5 / Long Rest (1 back per Short Rest)');
  });

  it('the planner offers Rage as a bonus action, not while it is on', () => {
    const d = derive(ogila.CHARACTER, lookup);
    expect(activationPlanChoices(d.availableActivations, {})).toContainEqual({
      id: 'activation:rage',
      name: 'Rage (start)',
      cost: 'bonus',
      unavailable: false
    });
    const raging = derive({ ...ogila.CHARACTER, activations: { rage: { active: true, usesRemaining: 4 } } }, lookup);
    expect(activationPlanChoices(raging.availableActivations, {}).some((c) => c.id === 'activation:rage')).toBe(false);
  });

  it('starting Rage says which once-per-Rage pools it restored', () => {
    const doc = { ...ogila.CHARACTER, resourcesSpent: { 'trigger/fanatical-focus/fanatical-focus': 1 } };
    const out = applyVitalsOps(vitalsOf(doc as unknown as Record<string, unknown>), vitalsLimitsFrom(doc, derive(doc, lookup)), [
      { op: 'activate', id: 'rage', on: true, spendUse: true }
    ]);
    expect(out.summary).toContain('Rage on (Fanatical Focus restored)');
  });

  it('every party fixture label names its character (the /sheet preview tabs)', () => {
    for (const p of Object.values(PARTY)) expect(p.character.name.startsWith(p.label.split(' — ')[0])).toBe(true);
  });
});
