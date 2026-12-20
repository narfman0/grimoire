import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { createVitalsQueue, type VitalsAck } from '../vitals-queue';
import { applyVitalsOps, vitalsOf, type VitalsLimits, type VitalsOp } from '$lib/rules/vitals-ops';

const limits: VitalsLimits = { maxHp: 30, resources: {}, hitDice: {} };
const base = vitalsOf({ currentHp: 20, tempHp: 0, conditions: [] });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('vitals queue', () => {
  it('applies instantly, survives a stale snapshot, and confirms on ack', async () => {
    const calls: Array<{ opId: string; ops: VitalsOp[]; d: ReturnType<typeof deferred<VitalsAck>> }> = [];
    const q = createVitalsQueue((_id, body) => {
      const d = deferred<VitalsAck>();
      calls.push({ ...body, d });
      return d.promise;
    });
    q.adopt('c', { vitals: base, limits, updatedAt: 100 });
    const p = q.submit('c', [{ op: 'damage', amount: 7 }]);
    expect(get(q.view).c.currentHp).toBe(13);
    expect(get(q.busy).has('c')).toBe(true);

    // Someone else's −3 lands first: a newer snapshot without our op.
    q.adopt('c', { vitals: { ...base, currentHp: 17 }, limits, updatedAt: 110, recentOpIds: ['other'] });
    expect(get(q.view).c.currentHp).toBe(10); // 17 − 7, no flicker back to 17

    // An older snapshot is ignored.
    q.adopt('c', { vitals: base, limits, updatedAt: 90 });
    expect(get(q.view).c.currentHp).toBe(10);

    // Server commits ours on top: 10.
    const after = applyVitalsOps({ ...base, currentHp: 17 }, limits, calls[0].ops).state;
    calls[0].d.resolve({ vitals: after, limits, updatedAt: 120, previousUpdatedAt: 110, undo: [], summary: '', recentOpIds: [calls[0].opId] });
    await p;
    expect(get(q.view).c.currentHp).toBe(10);
    expect(get(q.busy).has('c')).toBe(false);
    expect(q.isOwnOp(calls[0].opId)).toBe(true);
  });

  it('a snapshot listing the op id confirms it before the response arrives', () => {
    let opId = '';
    const q = createVitalsQueue((_id, body) => {
      opId = body.opId;
      return new Promise(() => {});
    });
    q.adopt('c', { vitals: base, limits, updatedAt: 100 });
    void q.submit('c', [{ op: 'damage', amount: 5 }]);
    q.adopt('c', { vitals: { ...base, currentHp: 15 }, limits, updatedAt: 105, recentOpIds: [opId] });
    expect(get(q.view).c.currentHp).toBe(15); // not 10: the snapshot already had it
    expect(get(q.busy).has('c')).toBe(false);
  });

  it('drops the op when the request fails', async () => {
    const q = createVitalsQueue(() => Promise.reject(new Error('offline')));
    q.adopt('c', { vitals: base, limits, updatedAt: 100 });
    await expect(q.submit('c', [{ op: 'damage', amount: 5 }])).rejects.toThrow('offline');
    expect(get(q.view).c.currentHp).toBe(20);
  });
});
