// Idempotency for vitals ops, in memory.
//
// Each request carries a client-generated opId. A phone on a flaky
// connection retries; the retry must not apply "−7" twice. We remember the
// result (or the in-flight promise, so a retry racing the original waits
// for it) for ten minutes and hand it back on a repeat.
//
// In memory on purpose: no migration, and like the live bus it assumes one
// app process (see $lib/server/live/bus). A restart forgets — a retry that
// straddles a deploy could double-apply, which is the accepted trade.

const TTL_MS = 10 * 60 * 1000;
const RECENT_PER_CHARACTER = 32;

const results = new Map<string, { expires: number; promise: Promise<unknown> }>();
const recent = new Map<string, string[]>();
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < 30_000 && results.size < 5000) return;
  lastSweep = now;
  for (const [k, v] of results) if (v.expires <= now) results.delete(k);
}

/** Run `fn` once per key within the TTL; repeats get the first outcome.
 *  Failures are forgotten so a retry can try again. */
export function rememberOp<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  sweep(now);
  const hit = results.get(key);
  if (hit && hit.expires > now) return hit.promise as Promise<T>;
  const promise = fn();
  results.set(key, { expires: now + TTL_MS, promise });
  promise.catch(() => {
    if (results.get(key)?.promise === promise) results.delete(key);
  });
  return promise;
}

/** Record that an op committed for this character. */
export function noteAppliedOp(characterId: string, opId: string): void {
  const list = recent.get(characterId) ?? [];
  if (!list.includes(opId)) list.push(opId);
  if (list.length > RECENT_PER_CHARACTER) list.splice(0, list.length - RECENT_PER_CHARACTER);
  recent.set(characterId, list);
}

/** Op ids recently applied to a character, oldest first. Snapshots carry
 *  these so a client can tell which of its pending ops a snapshot already
 *  includes. */
export function recentOpIds(characterId: string): string[] {
  return [...(recent.get(characterId) ?? [])];
}

/** Test hook. */
export function resetOpCache(): void {
  results.clear();
  recent.clear();
}
