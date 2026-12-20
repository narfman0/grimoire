// The party view's activity feed: combat and vitals changes only.
//
// The feed is seeded from the session timeline, which also records sheet
// build edits ("gained Longbow", "Wizard 10 → 11") and notes — noise at the
// table. Live entries come from vitals ops over SSE and are combat-only by
// construction; this filter makes the seed match.

import type { TimelineEntry } from './types';

/** Session-log kinds (see $lib/session-log/diff `logKindOf`) that are
 *  in-combat state: HP / temp HP, conditions, death saves, concentration,
 *  spell slots, resources (class pools, activation uses, hit dice, item
 *  charge pools), rests. Not: inventory, level, note. */
export const COMBAT_LOG_KINDS: ReadonlySet<string> = new Set([
  'hp',
  'condition',
  'death-save',
  'concentration',
  'spell-slot',
  'resource',
  'rest'
]);

export interface ActivityEntry {
  id: string;
  at: number;
  text: string;
}

export function activityFromLog(log: TimelineEntry[], limit: number): ActivityEntry[] {
  return log
    .filter((e) => e.source === 'session' && COMBAT_LOG_KINDS.has(e.kind))
    .slice(0, limit)
    .map((e) => ({ id: e.id, at: e.at, text: e.actorName ? `${e.summary} · ${e.actorName}` : e.summary }));
}
