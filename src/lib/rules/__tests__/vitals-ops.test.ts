import { describe, it, expect } from 'vitest';
import {
  applyVitalsOps,
  previewVitalsOps,
  vitalsOf,
  withVitals,
  vitalsLimitsFrom,
  vitalsDiffOps,
  withoutVitals,
  VitalsConflictError,
  VitalsOpError,
  type VitalsLimits,
  type VitalsOp,
  type VitalsState
} from '../vitals-ops';

const LIMITS: VitalsLimits = {
  maxHp: 30,
  resources: { 'spell-slot/L1': 4, 'spell-slot/L2': 2, 'class/barbarian/rage': 3 },
  hitDice: { fighter: 3, wizard: 2 },
  names: { 'class/barbarian/rage': 'Rage' },
  activations: {
    rage: { name: 'Rage', usesMax: 4, group: 'stance' },
    bladesong: { name: 'Bladesong', usesMax: 2, group: 'stance' },
    hex: { name: 'Hex', usesMax: null, concentration: true },
    bless: { name: 'Bless', usesMax: null, concentration: true }
  }
};

function state(over: Partial<VitalsState> = {}): VitalsState {
  return {
    ...vitalsOf({ currentHp: 20, tempHp: 0, conditions: [], hitDiceSpent: {} }),
    ...over
  };
}

const run = (s: VitalsState, ops: VitalsOp[], limits = LIMITS) => applyVitalsOps(s, limits, ops);

/** Apply ops, then their undo, and assert we're back to the exact start. */
function expectUndoRestores(s: VitalsState, ops: VitalsOp[], limits = LIMITS) {
  const r = run(s, ops, limits);
  const back = run(r.state, r.undo, limits).state;
  expect(back).toEqual(s);
  return r;
}

describe('damage', () => {
  it('soaks temp HP first, then HP, never below 0', () => {
    const r = run(state({ currentHp: 20, tempHp: 5 }), [{ op: 'damage', amount: 8 }]);
    expect([r.state.currentHp, r.state.tempHp]).toEqual([17, 0]);
    expect(run(state({ currentHp: 3 }), [{ op: 'damage', amount: 50 }]).state.currentHp).toBe(0);
  });

  it('routes through an active form after temp HP, overflowing to base HP', () => {
    const r = run(state({ currentHp: 20, tempHp: 2, form: { currentHp: 5, maxHp: 11 } }), [
      { op: 'damage', amount: 10 }
    ]);
    expect(r.state.tempHp).toBe(0);
    expect(r.state.form?.currentHp).toBe(0);
    expect(r.state.currentHp).toBe(17);
  });

  it('undo restores exact temp, form and base HP', () => {
    const r = expectUndoRestores(state({ currentHp: 20, tempHp: 3, form: { currentHp: 5, maxHp: 11 } }), [
      { op: 'damage', amount: 12 }
    ]);
    expect(r.undo).toEqual([
      { op: 'adjustTempHp', delta: 3 },
      { op: 'adjustFormHp', delta: 5 },
      { op: 'adjustHp', delta: 4 }
    ]);
  });

  it('damage at 0 with nothing to soak is a no-op', () => {
    const r = run(state({ currentHp: 0 }), [{ op: 'damage', amount: 5 }]);
    expect(r.summary).toBe('');
    expect(r.undo).toEqual([]);
  });

  it('concurrent damage deltas commute (any order, same total)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 50; trial++) {
      const start = state({ currentHp: 30, tempHp: Math.floor(rnd() * 8), form: rnd() < 0.3 ? { currentHp: 6, maxHp: 10 } : null });
      const ops: VitalsOp[] = Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => ({
        op: 'damage',
        amount: 1 + Math.floor(rnd() * 9)
      }));
      const shuffled = [...ops].sort(() => rnd() - 0.5);
      // One op at a time, as separate requests would land.
      const a = ops.reduce((s, op) => run(s, [op]).state, start);
      const b = shuffled.reduce((s, op) => run(s, [op]).state, start);
      expect(b).toEqual(a);
    }
  });
});

describe('heal', () => {
  it('caps at max HP', () => {
    expect(run(state({ currentHp: 25 }), [{ op: 'heal', amount: 50 }]).state.currentHp).toBe(30);
  });

  it('refuses without a known max', () => {
    expect(() => run(state(), [{ op: 'heal', amount: 1 }], { ...LIMITS, maxHp: null })).toThrow(VitalsOpError);
  });

  it('above 0 clears death saves and ends the 0-HP knockout; undo restores both', () => {
    const s = state({ currentHp: 0, deathSaves: { successes: 1, failures: 2 }, conditions: ['prone', 'unconscious'] });
    const r = expectUndoRestores(s, [{ op: 'heal', amount: 4 }]);
    expect(r.state.currentHp).toBe(4);
    expect(r.state.deathSaves).toBeNull();
    expect(r.state.conditions).toEqual(['prone']);
  });

  it('keeps unconscious when the character was already above 0 (Sleep)', () => {
    const r = run(state({ currentHp: 5, conditions: ['unconscious'] }), [{ op: 'heal', amount: 4 }]);
    expect(r.state.conditions).toEqual(['unconscious']);
  });
});

describe('absolute setters (compare-and-set)', () => {
  it('setHp applies when expected matches, clamped to [0, max]', () => {
    expect(run(state({ currentHp: 20 }), [{ op: 'setHp', value: 99, expected: 20 }]).state.currentHp).toBe(30);
    expect(run(state({ currentHp: 20 }), [{ op: 'setHp', value: -4, expected: 20 }]).state.currentHp).toBe(0);
  });

  it('setHp conflicts when HP moved', () => {
    try {
      run(state({ currentHp: 23 }), [{ op: 'setHp', value: 10, expected: 20 }]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(VitalsConflictError);
      expect((e as VitalsConflictError).actual).toBe(23);
    }
  });

  it('setTempHp conflicts on mismatch and undoes as a delta', () => {
    expect(() => run(state({ tempHp: 4 }), [{ op: 'setTempHp', value: 8, expected: 0 }])).toThrow(VitalsConflictError);
    const r = expectUndoRestores(state({ tempHp: 4 }), [{ op: 'setTempHp', value: 8, expected: 4 }]);
    expect(r.undo).toEqual([{ op: 'adjustTempHp', delta: -4 }]);
  });

  it('setHp above 0 clears death saves; undo restores them', () => {
    const r = expectUndoRestores(state({ currentHp: 0, deathSaves: { successes: 2, failures: 0 } }), [
      { op: 'setHp', value: 5, expected: 0 }
    ]);
    expect(r.state.deathSaves).toBeNull();
  });

  it('a conflicting op anywhere aborts the whole batch', () => {
    const s = state({ currentHp: 20 });
    expect(() => run(s, [{ op: 'damage', amount: 5 }, { op: 'setTempHp', value: 3, expected: 9 }])).toThrow();
    expect(s.currentHp).toBe(20);
  });
});

describe('temp HP and HP helpers', () => {
  it('grantTempHp keeps the higher value', () => {
    expect(run(state({ tempHp: 8 }), [{ op: 'grantTempHp', amount: 5 }]).state.tempHp).toBe(8);
    expectUndoRestores(state({ tempHp: 3 }), [{ op: 'grantTempHp', amount: 5 }]);
  });

  it('adjust ops clamp at both ends', () => {
    expect(run(state({ currentHp: 28 }), [{ op: 'adjustHp', delta: 9 }]).state.currentHp).toBe(30);
    expect(run(state({ currentHp: 2 }), [{ op: 'adjustHp', delta: -9 }]).state.currentHp).toBe(0);
    expect(run(state({ tempHp: 2 }), [{ op: 'adjustTempHp', delta: -9 }]).state.tempHp).toBe(0);
    expect(run(state({ form: { currentHp: 8, maxHp: 10 } }), [{ op: 'adjustFormHp', delta: 9 }]).state.form?.currentHp).toBe(10);
    expect(run(state(), [{ op: 'adjustFormHp', delta: 9 }]).state.form).toBeNull();
  });

  it('floorHp raises to at least the value and undoes', () => {
    const r = expectUndoRestores(state({ currentHp: 0 }), [{ op: 'floorHp', value: 1 }]);
    expect(r.state.currentHp).toBe(1);
    expect(run(state({ currentHp: 9 }), [{ op: 'floorHp', value: 1 }]).summary).toBe('');
  });
});

describe('resources', () => {
  it('spend / restore clamp to [0, max] and undo by what actually moved', () => {
    const s = state({ resourcesSpent: { 'spell-slot/L2': 1 } });
    const r = expectUndoRestores(s, [{ op: 'spend', key: 'spell-slot/L2', n: 5 }]);
    expect(r.state.resourcesSpent['spell-slot/L2']).toBe(2);
    expect(r.undo).toEqual([{ op: 'restore', key: 'spell-slot/L2', n: 1 }]);
    const back = expectUndoRestores(s, [{ op: 'restore', key: 'spell-slot/L2', n: 3 }]);
    expect(back.state.resourcesSpent['spell-slot/L2']).toBeUndefined();
  });

  it('refuses to spend an unknown key', () => {
    expect(() => run(state(), [{ op: 'spend', key: 'made-up' }])).toThrow(VitalsOpError);
  });

  it('names resources in the summary', () => {
    expect(run(state(), [{ op: 'spend', key: 'class/barbarian/rage' }]).summary).toBe('used Rage');
    expect(run(state(), [{ op: 'spend', key: 'spell-slot/L1' }]).summary).toBe('used level 1 slot');
  });

  it('hit dice clamp at the class level', () => {
    const r = expectUndoRestores(state({ hitDiceSpent: { fighter: 2 } }), [{ op: 'spendHitDie', classSlug: 'fighter', n: 4 }]);
    expect(r.state.hitDiceSpent.fighter).toBe(3);
    expect(run(state(), [{ op: 'restoreHitDie', classSlug: 'fighter' }]).summary).toBe('');
    expect(() => run(state(), [{ op: 'spendHitDie', classSlug: 'rogue' }])).toThrow(VitalsOpError);
  });

  it('spends of the same pool commute away from the bounds', () => {
    const s = state({ resourcesSpent: { 'spell-slot/L1': 1 } });
    const ops: VitalsOp[] = [
      { op: 'spend', key: 'spell-slot/L1' },
      { op: 'spend', key: 'spell-slot/L1', n: 2 },
      { op: 'restore', key: 'spell-slot/L1' }
    ];
    const a = ops.reduce((x, op) => run(x, [op]).state, s);
    const b = [...ops].reverse().reduce((x, op) => run(x, [op]).state, s);
    expect(a.resourcesSpent['spell-slot/L1']).toBe(3);
    expect(b).toEqual(a);
  });
});

describe('conditions', () => {
  it('add / remove are set operations and undo', () => {
    const s = state({ conditions: ['prone'] });
    const r = expectUndoRestores(s, [{ op: 'addCondition', condition: 'poisoned' }]);
    expect(r.state.conditions).toEqual(['prone', 'poisoned']);
    expect(run(s, [{ op: 'addCondition', condition: 'prone' }]).summary).toBe('');
    expectUndoRestores(s, [{ op: 'removeCondition', condition: 'prone' }]);
    expect(run(s, [{ op: 'removeCondition', condition: 'blinded' }]).summary).toBe('');
  });

  it('exhaustion carries a level, clamped to [0, 10]; 0 removes it', () => {
    let r = run(state(), [{ op: 'addCondition', condition: 'exhaustion' }]);
    expect(r.state.conditionStacks.exhaustion).toBe(1);
    r = run(r.state, [{ op: 'conditionLevel', condition: 'exhaustion', delta: 20 }]);
    expect(r.state.conditionStacks.exhaustion).toBe(10);
    r = run(r.state, [{ op: 'conditionLevel', condition: 'exhaustion', delta: -20 }]);
    expect(r.state.conditions).toEqual([]);
    expect(r.state.conditionStacks).toEqual({});
  });

  it('level and removal undo to the exact stack', () => {
    const s = state({ conditions: ['exhaustion'], conditionStacks: { exhaustion: 3 } });
    expectUndoRestores(s, [{ op: 'conditionLevel', condition: 'exhaustion', delta: 1 }]);
    expectUndoRestores(s, [{ op: 'conditionLevel', condition: 'exhaustion', delta: -3 }]);
    expectUndoRestores(s, [{ op: 'removeCondition', condition: 'exhaustion' }]);
    expectUndoRestores(state(), [{ op: 'conditionLevel', condition: 'exhaustion', delta: 2 }]);
  });
});

describe('death saves, concentration, inspiration, economy', () => {
  it('death saves clamp to [0, 3] and undo', () => {
    const s = state({ currentHp: 0, deathSaves: { successes: 2, failures: 0 } });
    const r = expectUndoRestores(s, [{ op: 'deathSave', result: 'success', delta: 1 }, { op: 'deathSave', result: 'success', delta: 1 }]);
    expect(r.state.deathSaves).toEqual({ successes: 3, failures: 0 });
    expect(run(state(), [{ op: 'deathSave', result: 'failure', delta: -1 }]).summary).toBe('');
    expectUndoRestores(s, [{ op: 'clearDeathSaves' }]);
  });

  it('concentration starts, replaces and drops with exact undo', () => {
    const s = state({ concentrating: { label: 'Bless', sinceRound: 2 } });
    const r = expectUndoRestores(s, [{ op: 'concentrate', label: 'Haste' }]);
    expect(r.state.concentrating).toEqual({ label: 'Haste' });
    expectUndoRestores(s, [{ op: 'dropConcentration' }]);
    expectUndoRestores(state(), [{ op: 'concentrate', label: 'Bless' }]);
  });

  it('inspiration toggles', () => {
    expectUndoRestores(state(), [{ op: 'inspiration', on: true }]);
  });

  it('economy and movement, clamped at 0, and new round resets all', () => {
    const s = state();
    let r = run(s, [
      { op: 'economy', field: 'action', used: true },
      { op: 'economy', field: 'reaction', used: true },
      { op: 'movement', delta: 25 }
    ]);
    expect(r.state.economy).toEqual({ action: true, bonusAction: false, reaction: true, movement: 25 });
    expect(run(r.state, [{ op: 'movement', delta: -40 }]).state.economy.movement).toBe(0);
    expectUndoRestores(r.state, [{ op: 'movement', delta: -40 }]);
    const fresh = expectUndoRestores(r.state, [{ op: 'newRound' }]);
    expect(fresh.state.economy).toEqual({ action: false, bonusAction: false, reaction: false, movement: 0 });
    r = run(s, [{ op: 'newRound' }]);
    expect(r.summary).toBe('');
  });
});

describe('document projection', () => {
  const doc = {
    id: 'x',
    name: 'Hero',
    inventory: [{ contentSlug: 'rope' }],
    currentHp: 10,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    resourcesSpent: { 'spell-slot/L1': 0, other: 2 },
    polymorphForm: { slug: 'wolf', sourceContent: { kind: 'spell', slug: 'x' }, currentHp: 4, maxHp: 11 }
  };

  it('round-trips without touching unrelated fields or shapes', () => {
    expect(withVitals(doc, vitalsOf(doc))).toEqual(doc);
  });

  it('writes only what changed and copies the rest through', () => {
    const r = run(vitalsOf(doc), [{ op: 'damage', amount: 6 }, { op: 'spend', key: 'spell-slot/L1' }, { op: 'inspiration', on: true }]);
    const next = withVitals(doc, r.state) as typeof doc & Record<string, unknown>;
    expect(next.inventory).toBe(doc.inventory);
    expect(next.polymorphForm.currentHp).toBe(0);
    expect(next.polymorphForm.slug).toBe('wolf');
    expect(next.currentHp).toBe(8);
    expect(next.resourcesSpent).toEqual({ 'spell-slot/L1': 1, other: 2 });
    expect(next.heroicInspiration).toBe(true);
    expect('actionUsedThisRound' in next).toBe(false);
  });

  it('previewVitalsOps skips ops that would conflict', () => {
    const s = previewVitalsOps(vitalsOf(doc), LIMITS, [
      { op: 'setHp', value: 1, expected: 99 },
      { op: 'damage', amount: 1 }
    ]);
    expect(s.tempHp).toBe(0);
    expect(s.form?.currentHp).toBe(3);
  });
});

describe('vitalsDiffOps', () => {
  it('reproduces any op-reachable state as deltas', () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    const gen = (): VitalsOp =>
      pick<() => VitalsOp>([
        () => ({ op: 'damage', amount: Math.floor(rnd() * 12) }),
        () => ({ op: 'heal', amount: Math.floor(rnd() * 12) }),
        () => ({ op: 'grantTempHp', amount: Math.floor(rnd() * 8) }),
        () => ({ op: 'spend', key: pick(['spell-slot/L1', 'spell-slot/L2', 'class/barbarian/rage']), n: 1 + Math.floor(rnd() * 2) }),
        () => ({ op: 'restore', key: pick(['spell-slot/L1', 'class/barbarian/rage']) }),
        () => ({ op: 'spendHitDie', classSlug: pick(['fighter', 'wizard']) }),
        () => ({ op: 'addCondition', condition: pick(['prone', 'poisoned', 'exhaustion', 'unconscious']) }),
        () => ({ op: 'removeCondition', condition: pick(['prone', 'exhaustion']) }),
        () => ({ op: 'conditionLevel', condition: pick(['exhaustion', 'poisoned']), delta: pick([-1, 1, 2]) }),
        () => ({ op: 'deathSave', result: pick(['success', 'failure'] as const), delta: pick([-1, 1]) }),
        () => (rnd() < 0.5 ? { op: 'concentrate', label: pick(['Bless', 'Haste']) } : { op: 'dropConcentration' }),
        () => ({ op: 'inspiration', on: rnd() < 0.5 }),
        () => ({ op: 'economy', field: pick(['action', 'bonusAction', 'reaction'] as const), used: rnd() < 0.5 }),
        () => ({ op: 'movement', delta: pick([-10, 5, 15]) }),
        () => ({ op: 'newRound' }),
        () => ({ op: 'activate', id: pick(['rage', 'bladesong', 'hex', 'bless']), on: rnd() < 0.6, spendUse: rnd() < 0.5 }),
        () => ({ op: 'spendActivation', id: pick(['rage', 'bladesong']) }),
        () => ({ op: 'restoreActivation', id: 'rage' })
      ])();
    for (let trial = 0; trial < 200; trial++) {
      const before = previewVitalsOps(state({ form: rnd() < 0.3 ? { currentHp: 5, maxHp: 9 } : null }), LIMITS, Array.from({ length: 6 }, gen));
      const after = previewVitalsOps(before, LIMITS, Array.from({ length: 8 }, gen));
      expect(run(before, vitalsDiffOps(before, after, LIMITS)).state).toEqual(after);
    }
  });

  it('withoutVitals keeps everything else, including the form', () => {
    const doc = { name: 'x', currentHp: 3, conditions: ['prone'], polymorphForm: { slug: 'wolf', currentHp: 2, maxHp: 9 } };
    expect(withoutVitals(doc)).toEqual({ name: 'x', polymorphForm: { slug: 'wolf', maxHp: 9 } });
  });
});

describe('activations (Rage and friends)', () => {
  it('spend / restore uses clamp to [0, usesMax]; full means nothing stored', () => {
    let r = expectUndoRestores(state(), [{ op: 'spendActivation', id: 'rage' }]);
    expect(r.state.activations.rage).toEqual({ active: false, usesRemaining: 3 });
    expect(r.summary).toBe('used Rage');
    r = run(r.state, [{ op: 'spendActivation', id: 'rage', n: 9 }]);
    expect(r.state.activations.rage.usesRemaining).toBe(0);
    r = run(r.state, [{ op: 'restoreActivation', id: 'rage', n: 9 }]);
    expect(r.state.activations).toEqual({});
    expect(() => run(state(), [{ op: 'spendActivation', id: 'hex' }])).toThrow(VitalsOpError);
    expect(() => run(state(), [{ op: 'spendActivation', id: 'nope' }])).toThrow(VitalsOpError);
  });

  it('activating with spendUse spends one use; a second tap is a no-op', () => {
    const r = expectUndoRestores(state(), [{ op: 'activate', id: 'rage', on: true, spendUse: true }]);
    expect(r.state.activations.rage).toEqual({ active: true, usesRemaining: 3 });
    expect(r.summary).toBe('Rage on');
    const again = run(r.state, [{ op: 'activate', id: 'rage', on: true, spendUse: true }]);
    expect(again.summary).toBe('');
    expect(again.state.activations.rage.usesRemaining).toBe(3);
  });

  it('refuses to start with no uses left', () => {
    const s = state({ activations: { rage: { active: false, usesRemaining: 0 } } });
    try {
      run(s, [{ op: 'activate', id: 'rage', on: true, spendUse: true }]);
      expect.unreachable();
    } catch (e) {
      expect((e as VitalsOpError).code).toBe('no-uses');
    }
  });

  it('switching on ends the rest of its group, and undo brings it back', () => {
    const s = state({ activations: { bladesong: { active: true, usesRemaining: 1 } } });
    const r = expectUndoRestores(s, [{ op: 'activate', id: 'rage', on: true, spendUse: true }]);
    expect(r.state.activations.bladesong).toEqual({ active: false, usesRemaining: 1 });
    expect(r.state.activations.rage.active).toBe(true);
  });

  it('concentration activations move concentration, with exact undo', () => {
    const s = state({ concentrating: { label: 'Bless', sinceRound: 2 }, activations: { bless: { active: true, usesRemaining: null } } });
    const r = expectUndoRestores(s, [{ op: 'activate', id: 'hex', on: true }]);
    expect(r.state.concentrating).toEqual({ label: 'Hex' });
    expect(r.state.activations.bless).toBeUndefined();
    const off = expectUndoRestores(r.state, [{ op: 'activate', id: 'hex', on: false }]);
    expect(off.state.concentrating).toBeNull();
  });

  it('projects onto doc.activations keeping variant and slot', () => {
    const doc = { activations: { rage: { active: false, variant: 'bear' }, hex: { active: false, slot: 3 } } };
    const r = run(vitalsOf(doc), [{ op: 'activate', id: 'rage', on: true, spendUse: true }]);
    const next = withVitals(doc, r.state) as { activations: Record<string, unknown> };
    expect(next.activations).toEqual({
      rage: { active: true, variant: 'bear', usesRemaining: 3 },
      hex: { active: false, slot: 3 }
    });
    expect(withoutVitals(next)).toEqual(withoutVitals(doc));
  });
});

describe('vitalsLimitsFrom', () => {
  it('collects slots, resources, class resources and hit dice', () => {
    const limits = vitalsLimitsFrom(
      { classes: [{ slug: 'warlock', level: 3 }, { slug: 'fighter', level: 1 }] },
      {
        stats: { hp: { max: 22 }, spellSlots: { 2: { max: 2, used: 0 }, 3: { max: 0, used: 0 } } },
        resources: [{ id: 'feat/lucky/luck', name: 'Luck', max: 3 }],
        classResources: [{ id: 'cd', name: 'Channel Divinity', max: 2 }]
      } as never
    );
    expect(limits).toEqual({
      maxHp: 22,
      resources: { 'spell-slot/L2': 2, 'feat/lucky/luck': 3, cd: 2 },
      hitDice: { warlock: 3, fighter: 1 },
      names: { 'spell-slot/L2': 'level 2 slot', 'feat/lucky/luck': 'Luck', cd: 'Channel Divinity' },
      activations: {}
    });
  });
});
