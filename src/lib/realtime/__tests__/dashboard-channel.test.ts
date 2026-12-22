// @vitest-environment jsdom
//
// connectDashboard is always seeded from the page load that just built the
// dashboard, so it must not poll again at once — the first refresh comes one
// poll interval later (2 s while the live stream is down).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { connectDashboard, POLL_INTERVAL_MS, type ConnectedDashboard } from '../dashboard-channel';
import type { PartyDashboard } from '$lib/dashboard/types';

const seed = { party: [] } as unknown as PartyDashboard;
const polled = { party: [], polled: true } as unknown as PartyDashboard;

describe('connectDashboard first poll', () => {
  let originalFetch: typeof fetch;
  let conn: ConnectedDashboard;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    originalFetch = globalThis.fetch;
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(polled), {
          status: 200,
          headers: { 'content-type': 'application/json', etag: '"x"' }
        })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    conn?.destroy();
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
  });

  it('does not refetch the seeded dashboard on open', async () => {
    conn = connectDashboard({ url: '/api/campaigns/X/dashboard', seed });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(get(conn.data)).toBe(seed);
    expect(get(conn.status)).toBe('open');
  });

  it('polls within the normal interval when there is no live stream', async () => {
    conn = connectDashboard({ url: '/api/campaigns/X/dashboard', seed });
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(get(conn.data)).toMatchObject({ polled: true });
  });

  it('polls within the normal interval when the live stream fails', async () => {
    const sources: Array<EventTarget & { close(): void }> = [];
    class FakeEventSource extends EventTarget {
      constructor(public url: string) {
        super();
        sources.push(this);
      }
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    try {
      conn = connectDashboard({ url: '/api/campaigns/X/dashboard', seed, liveUrl: '/live' });
      sources[0].dispatchEvent(new Event('error'));
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
