// In-process event bus for live campaign updates (the party view's SSE
// stream, GET /api/campaigns/[code]/live).
//
// IN-PROCESS ONLY. Subscribers and publishers must share one Node process,
// which holds today because prod is a single Fly machine running one
// `node build/` (fly.toml; `fly scale show` = 1). Scaling the app to a
// second machine would silently split the audience — a write on machine A
// would never reach a stream held open on machine B — and needs a shared
// channel (SQLite polling, Redis, LISTEN/NOTIFY…) before it happens. The 2 s
// poll every client keeps as its fallback would still converge, just slowly.
//
// Publishers call `publish` only after their transaction commits, so a
// subscriber never sees a change that could still roll back.

import type { VitalsLimits, VitalsState } from '$lib/rules/vitals-ops';

export interface VitalsEvent {
  type: 'vitals';
  /** Every campaign the character is linked to (campaign_characters). */
  campaignIds: string[];
  characterId: string;
  /** ms since epoch — characters.updatedAt after the write. */
  updatedAt: number;
  vitals: VitalsState;
  limits: VitalsLimits;
  /** Op ids recently applied to this character, newest last — lets a
   *  client drop its pending copies of ops this snapshot already contains. */
  recentOpIds: string[];
  actor: { username: string } | null;
  /** "−7 HP; used level 1 slot" — empty for writes that weren't vitals ops
   *  (a whole-sheet save). */
  summary: string;
  opId: string | null;
}

export type LiveEvent = VitalsEvent;
type Listener = (event: LiveEvent) => void;

const byCampaign = new Map<string, Set<Listener>>();

export function subscribe(campaignId: string, listener: Listener): () => void {
  let set = byCampaign.get(campaignId);
  if (!set) {
    set = new Set();
    byCampaign.set(campaignId, set);
  }
  set.add(listener);
  return () => {
    const s = byCampaign.get(campaignId);
    if (!s) return;
    s.delete(listener);
    if (s.size === 0) byCampaign.delete(campaignId);
  };
}

export function publish(event: LiveEvent): void {
  const seen = new Set<Listener>();
  for (const campaignId of event.campaignIds) {
    for (const listener of byCampaign.get(campaignId) ?? []) {
      if (seen.has(listener)) continue;
      seen.add(listener);
      try {
        listener(event);
      } catch {
        // A broken subscriber (closed stream) must not stop the others.
      }
    }
  }
}

/** Open subscriptions for a campaign — for tests and diagnostics. */
export function subscriberCount(campaignId: string): number {
  return byCampaign.get(campaignId)?.size ?? 0;
}
