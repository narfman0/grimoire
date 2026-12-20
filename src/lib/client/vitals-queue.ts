// Optimistic vitals for the party view: per character, the last server
// snapshot plus the ops this tab has sent but the server hasn't confirmed.
// What renders is `previewVitalsOps(snapshot, limits, pending)`, so a tap
// shows instantly and a server snapshot (poll or SSE) arriving mid-flight
// never flickers it away — the op is simply re-applied on top until the
// snapshot proves it already contains it.
//
// "Proves" = the snapshot's `recentOpIds` lists the op's id (the server
// remembers the last few op ids per character; see
// $lib/server/vitals/op-cache), or the request's own response arrives.
// Snapshots older than the one we hold (by updatedAt) are ignored.

import { derived, get, writable, type Readable } from 'svelte/store';
import { previewVitalsOps, type VitalsLimits, type VitalsOp, type VitalsState } from '$lib/rules/vitals-ops';

export interface VitalsSnapshot {
  vitals: VitalsState;
  limits: VitalsLimits;
  updatedAt: number;
  recentOpIds?: string[];
}

export interface VitalsAck extends VitalsSnapshot {
  previousUpdatedAt: number;
  undo: VitalsOp[];
  summary: string;
}

interface Pending {
  opId: string;
  ops: VitalsOp[];
}

interface Entry {
  base: VitalsState;
  limits: VitalsLimits;
  updatedAt: number;
  pending: Pending[];
}

export type SendVitals = (characterId: string, body: { opId: string; ops: VitalsOp[] }) => Promise<VitalsAck>;

export interface VitalsQueue {
  /** Rendered (optimistic) vitals per character. */
  view: Readable<Record<string, VitalsState>>;
  /** Limits per character (from the latest snapshot). */
  limits: Readable<Record<string, VitalsLimits>>;
  /** Character ids with unconfirmed ops. */
  busy: Readable<Set<string>>;
  /** Feed a server snapshot (SSR seed, poll, SSE event, or a response). */
  adopt(characterId: string, snap: VitalsSnapshot): void;
  /** Apply ops optimistically and send them. Resolves with the server's
   *  answer; rejects (after dropping the ops) when the request fails. */
  submit(characterId: string, ops: VitalsOp[]): Promise<VitalsAck>;
  /** The op ids this tab has in flight — an SSE event carrying one of
   *  these is our own echo. */
  isOwnOp(opId: string | null): boolean;
}

function uuid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : // Old Safari: not cryptographic, only needs to be unique per tab.
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
}

export function createVitalsQueue(send: SendVitals): VitalsQueue {
  const entries = writable<Record<string, Entry>>({});
  /** Every op id this tab sent in the last while (not just pending ones),
   *  so a late SSE echo of an acknowledged op is still recognised. */
  const sent = new Set<string>();

  const view = derived(entries, ($e) => {
    const out: Record<string, VitalsState> = {};
    for (const [id, e] of Object.entries($e)) {
      out[id] = e.pending.length
        ? previewVitalsOps(e.base, e.limits, e.pending.flatMap((p) => p.ops))
        : e.base;
    }
    return out;
  });
  const limits = derived(entries, ($e) => {
    const out: Record<string, VitalsLimits> = {};
    for (const [id, e] of Object.entries($e)) out[id] = e.limits;
    return out;
  });
  const busy = derived(entries, ($e) => new Set(Object.keys($e).filter((id) => $e[id].pending.length > 0)));

  function adopt(characterId: string, snap: VitalsSnapshot) {
    entries.update((all) => {
      const cur = all[characterId];
      const recent = new Set(snap.recentOpIds ?? []);
      const pending = (cur?.pending ?? []).filter((p) => !recent.has(p.opId));
      if (cur && snap.updatedAt < cur.updatedAt) {
        // Older than what we hold — keep our base, but still let it confirm ops.
        if (pending.length === cur.pending.length) return all;
        return { ...all, [characterId]: { ...cur, pending } };
      }
      return {
        ...all,
        [characterId]: { base: snap.vitals, limits: snap.limits, updatedAt: snap.updatedAt, pending }
      };
    });
  }

  function drop(characterId: string, opId: string) {
    entries.update((all) => {
      const cur = all[characterId];
      if (!cur) return all;
      return { ...all, [characterId]: { ...cur, pending: cur.pending.filter((p) => p.opId !== opId) } };
    });
  }

  async function submit(characterId: string, ops: VitalsOp[]): Promise<VitalsAck> {
    if (!get(entries)[characterId]) throw new Error('no vitals snapshot for this character');
    const opId = uuid();
    sent.add(opId);
    if (sent.size > 200) sent.delete(sent.values().next().value as string);
    entries.update((all) => {
      const cur = all[characterId];
      return { ...all, [characterId]: { ...cur, pending: [...cur.pending, { opId, ops }] } };
    });
    try {
      const ack = await send(characterId, { opId, ops });
      // The ack's recentOpIds include this op, so adopting confirms it.
      adopt(characterId, { ...ack, recentOpIds: [...(ack.recentOpIds ?? []), opId] });
      drop(characterId, opId);
      return ack;
    } catch (err) {
      drop(characterId, opId);
      throw err;
    }
  }

  return {
    view,
    limits,
    busy,
    adopt,
    submit,
    isOwnOp: (opId) => !!opId && sent.has(opId)
  };
}
