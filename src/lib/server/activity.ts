// Who is using the app right now, for the feedback agent worker: it holds a
// release while a session is on (GET /api/feedback/activity,
// docs/feedback-flow.md).
//
// In memory only. Grimoire runs on one Fly machine, so one process sees every
// request; a restart (every deploy) resets it, which reads as "nobody here"
// until the next request or poll arrives — at most a couple of seconds for
// an open encounter page.
//
// Recording is a Map.set per request; pruning runs at most once a minute.

export const ACTIVITY_WINDOW_MS = 15 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 1000;

const users = new Map<string, number>();
const encounters = new Map<string, number>();
let lastPrune = 0;

function prune(now: number): void {
  if (now - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now;
  const cutoff = now - ACTIVITY_WINDOW_MS;
  for (const map of [users, encounters]) {
    for (const [key, at] of map) if (at < cutoff) map.delete(key);
  }
}

/** A signed-in browser request (not an API token: that is the worker). */
export function recordUserActivity(userId: string, now = Date.now()): void {
  users.set(userId, now);
  prune(now);
}

/** A poll of GET /api/encounters/[id]/state. */
export function recordEncounterPoll(encounterId: string, now = Date.now()): void {
  encounters.set(encounterId, now);
  prune(now);
}

export interface ActivitySummary {
  activeUsers: number;
  activeEncounters: number;
  lastActivityAt: number | null;
}

/** Activity over the last 15 minutes. */
export function activitySummary(now = Date.now()): ActivitySummary {
  const cutoff = now - ACTIVITY_WINDOW_MS;
  let activeUsers = 0;
  let activeEncounters = 0;
  let last: number | null = null;
  for (const at of users.values()) {
    if (at < cutoff) continue;
    activeUsers++;
    if (last === null || at > last) last = at;
  }
  for (const at of encounters.values()) {
    if (at < cutoff) continue;
    activeEncounters++;
    if (last === null || at > last) last = at;
  }
  return { activeUsers, activeEncounters, lastActivityAt: last };
}

/** Tests only. */
export function resetActivity(): void {
  users.clear();
  encounters.clear();
  lastPrune = 0;
}
