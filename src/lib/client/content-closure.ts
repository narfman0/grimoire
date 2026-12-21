// Client half of the content closure (see $lib/rules/content-closure).
//
// The sheet holds the closure the server shipped and derives against it.
// When derive() or a display helper asks for a group the closure doesn't
// hold — the user added an item or feat, changed species, a poll brought
// in someone else's edit — the lookup answers undefined for now, the group
// is queued, and one batched GET /api/characters/[id]/content fetches every
// queued group. Merging bumps `version`, and the page re-derives.

import { closureLookup, groupOfMapKey } from '$lib/rules/content-closure';
import type { ContentLookup, ContentRow } from '$lib/rules/types';
import { api } from '$lib/client/api';

export interface ClosurePayload {
  contentMap: Record<string, ContentRow>;
  contentGroups: string[];
}

export type ClosureFetcher = (groups: string[]) => Promise<ClosurePayload>;

/** Default fetcher: the character's content endpoint, scoped like the page. */
export function characterContentFetcher(
  characterId: string,
  campaignId: string | null
): ClosureFetcher {
  return (groups) => {
    const q = new URLSearchParams({ groups: groups.join(',') });
    if (campaignId) q.set('campaignId', campaignId);
    // Silent: a background top-up failing shouldn't toast; the row just
    // stays unresolved, as it would have been missing before.
    return api.get<ClosurePayload>(`/api/characters/${characterId}/content?${q}`, {
      silent: true
    });
  };
}

const BATCH = 200;

export class ContentClosureStore {
  private map: Record<string, ContentRow> = {};
  private groups = new Set<string>();
  /** Queued, in flight, or failed — never re-requested this page life. */
  private requested = new Set<string>();
  private queue: string[] = [];
  private scheduled = false;
  private inflight: Promise<void> | null = null;

  constructor(
    payload: ClosurePayload,
    private readonly fetcher: ClosureFetcher,
    private readonly onChange: () => void
  ) {
    this.reset(payload);
  }

  /** Take a fresh server payload (page data reloaded). Groups fetched
   *  earlier that the new payload doesn't hold are kept. */
  reset(payload: ClosurePayload): void {
    const kept: Record<string, ContentRow> = {};
    for (const key in this.map) {
      if (!payload.contentGroups.includes(groupOfMapKey(key))) kept[key] = this.map[key];
    }
    this.map = { ...payload.contentMap, ...kept };
    const keptGroups = [...this.groups].filter((g) => !payload.contentGroups.includes(g));
    this.groups = new Set([...payload.contentGroups, ...keptGroups]);
  }

  /** A lookup over what's held now; misses queue a fetch. Build a new one
   *  after each `onChange` so reactive callers re-run. */
  lookup(): ContentLookup {
    return closureLookup(this.map, this.groups, (g) => this.want(g));
  }

  /** Resolves once every queued fetch has settled (tests, awaiting edits). */
  async settled(): Promise<void> {
    while (this.scheduled || this.inflight) {
      if (this.inflight) await this.inflight;
      else await Promise.resolve();
    }
  }

  private want(group: string): void {
    if (this.groups.has(group) || this.requested.has(group)) return;
    this.requested.add(group);
    this.queue.push(group);
    if (this.scheduled) return;
    this.scheduled = true;
    // Batch every miss of the current derive() pass into one request.
    queueMicrotask(() => {
      this.scheduled = false;
      void this.flush();
    });
  }

  private async flush(): Promise<void> {
    if (this.inflight) await this.inflight;
    if (this.queue.length === 0) return;
    const batch = this.queue.splice(0, BATCH);
    this.inflight = (async () => {
      try {
        const res = await this.fetcher(batch);
        this.map = { ...this.map, ...res.contentMap };
        for (const g of res.contentGroups) this.groups.add(g);
        this.onChange();
      } catch {
        // Leave the groups unresolved; `requested` stops a retry storm.
      } finally {
        this.inflight = null;
      }
    })();
    await this.inflight;
    if (this.queue.length > 0) await this.flush();
  }
}
