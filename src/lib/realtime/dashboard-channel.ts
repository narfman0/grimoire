// Browser-side live channel for the party dashboard.
//
// Two sources, one store:
//   - SSE (`liveUrl`, GET …/live): pushes each committed vitals change as it
//     happens. Optional — the spectator and table views pass it; anything
//     else can stay poll-only.
//   - The 2 s short poll with ETag (same model as character-channel /
//     encounter-channel), which remains the source of truth for everything
//     the stream doesn't carry (encounter strip, log, new party members).
//     While the stream is connected the poll stretches to a 15 s safety
//     refresh; when the stream errors it drops back to 2 s, and a reconnect
//     triggers an immediate full refresh to cover anything missed.
//
// Per party member, newer wins by `updatedAt`: a poll that was in flight
// when a pushed change arrived can't roll that member back.
//
// Polls use raw fetch rather than the `api` helper on purpose, like the
// other channels: a dropped poll is routine on a phone and must not toast.

import { writable, type Readable } from 'svelte/store';
import type { LiveVitalsEvent, PartyDashboard } from '$lib/dashboard/types';
import { memberWithVitals } from '$lib/dashboard/vitals';

export type DashboardStatus = 'connecting' | 'open' | 'gone' | 'closed';

export interface ConnectedDashboard {
  data: Readable<PartyDashboard>;
  /** 'gone' = the server answered 404/403: the spectator link was revoked or
   *  regenerated (or membership ended). Polling stops. */
  status: Readable<DashboardStatus>;
  /** True while the SSE stream is connected. */
  live: Readable<boolean>;
  refresh(): Promise<void>;
  destroy(): void;
}

export const POLL_INTERVAL_MS = 2000;
export const LIVE_POLL_INTERVAL_MS = 15000;
const MAX_ERRORS_BEFORE_RECONNECTING_STATUS = 3;

/** Keep whichever copy of each party member is newer. */
export function mergeNewer(prev: PartyDashboard, next: PartyDashboard): PartyDashboard {
  const byId = new Map(prev.party.map((m) => [m.id, m]));
  return {
    ...next,
    party: next.party.map((m) => {
      const old = byId.get(m.id);
      return old && old.updatedAt > m.updatedAt ? { ...m, ...pickVitals(old) } : m;
    })
  };
}

function pickVitals(m: PartyDashboard['party'][number]) {
  const { vitals, limits, updatedAt, recentOpIds, currentHp, tempHp, maxHp, conditions, concentrating, deathSaves, spellSlots, resources } = m;
  return { vitals, limits, updatedAt, recentOpIds, currentHp, tempHp, maxHp, conditions, concentrating, deathSaves, spellSlots, resources };
}

/** Fold one pushed vitals event into the dashboard. */
export function applyLiveEvent(d: PartyDashboard, e: LiveVitalsEvent): PartyDashboard {
  let hit = false;
  const party = d.party.map((m) => {
    if (m.id !== e.characterId || m.updatedAt > e.updatedAt) return m;
    hit = true;
    return {
      ...memberWithVitals(m, e.vitals, e.limits),
      updatedAt: e.updatedAt,
      recentOpIds: e.recentOpIds
    };
  });
  return hit ? { ...d, party } : d;
}

export function connectDashboard(opts: {
  url: string;
  seed: PartyDashboard;
  liveUrl?: string;
  onLive?: (e: LiveVitalsEvent) => void;
}): ConnectedDashboard {
  let current = opts.seed;
  const data = writable<PartyDashboard>(opts.seed);
  // The seed is the dashboard the page load just built, so the channel
  // starts 'open' and doesn't poll at once (that rebuilt the same dashboard
  // on the server right after SSR); the first poll comes one interval later.
  const status = writable<DashboardStatus>('open');
  const live = writable(false);
  let timer: ReturnType<typeof setInterval> | null = null;
  let interval = 0;
  let etag: string | null = null;
  let destroyed = false;
  let errors = 0;
  let es: EventSource | null = null;

  function set(next: PartyDashboard) {
    current = next;
    data.set(next);
  }

  function schedule(ms: number) {
    if (destroyed || interval === ms) return;
    stop();
    interval = ms;
    timer = setInterval(() => void poll(), ms);
  }

  function stop() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    interval = 0;
  }

  async function poll() {
    if (destroyed) return;
    try {
      const res = await fetch(opts.url, {
        headers: etag ? { 'if-none-match': etag } : {}
      });
      if (res.status === 304) {
        errors = 0;
        status.set('open');
        return;
      }
      if (res.status === 404 || res.status === 403 || res.status === 401) {
        stop();
        es?.close();
        status.set('gone');
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as PartyDashboard;
      if (destroyed) return;
      etag = res.headers.get('etag');
      errors = 0;
      set(mergeNewer(current, body));
      status.set('open');
    } catch {
      errors++;
      if (errors >= MAX_ERRORS_BEFORE_RECONNECTING_STATUS) status.set('connecting');
    }
  }

  function connectLive(url: string) {
    if (typeof EventSource === 'undefined') return;
    let wasDown = false;
    es = new EventSource(url);
    es.addEventListener('open', () => {
      live.set(true);
      schedule(LIVE_POLL_INTERVAL_MS);
      // A reconnect may have missed events — resync in full.
      if (wasDown) void poll();
      wasDown = false;
    });
    es.addEventListener('error', () => {
      live.set(false);
      wasDown = true;
      schedule(POLL_INTERVAL_MS);
    });
    es.addEventListener('vitals', (msg) => {
      let e: LiveVitalsEvent;
      try {
        e = JSON.parse((msg as MessageEvent<string>).data) as LiveVitalsEvent;
      } catch {
        return;
      }
      set(applyLiveEvent(current, e));
      opts.onLive?.(e);
    });
  }

  if (typeof window !== 'undefined') {
    schedule(POLL_INTERVAL_MS);
    if (opts.liveUrl) connectLive(opts.liveUrl);
  }

  return {
    data: { subscribe: data.subscribe },
    status: { subscribe: status.subscribe },
    live: { subscribe: live.subscribe },
    refresh: poll,
    destroy() {
      destroyed = true;
      stop();
      es?.close();
      es = null;
      live.set(false);
      status.set('closed');
    }
  };
}
