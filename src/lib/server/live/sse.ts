// Server-sent-events stream over the in-process live bus (./bus — read its
// header: single app machine only).
//
// Wire format:
//   retry: 3000            reconnect hint for EventSource
//   event: vitals          one per committed vitals change, JSON data
//   : ping                 heartbeat comment every 20 s — Fly's proxy drops
//                          idle connections, and an open stream keeps the
//                          (auto-stopping) machine awake, which is intended
//                          while people are at the table.
//
// Clients treat the stream as an accelerator, not the source of truth: they
// keep polling (slowly while connected, every 2 s otherwise) and refresh in
// full on reconnect, so a missed event costs latency, never correctness.

import { subscribe, type LiveEvent } from './bus';

export const HEARTBEAT_MS = 20_000;
export const RETRY_MS = 3_000;

/** The event as sent to a browser: no campaign ids (a character linked to
 *  two campaigns must not tell one table about the other). */
function wire(event: LiveEvent): string {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { campaignIds, ...rest } = event;
  return `event: ${event.type}\ndata: ${JSON.stringify(rest)}\n\n`;
}

export function liveStream(
  campaignId: string,
  signal: AbortSignal,
  opts: { heartbeatMs?: number } = {}
): Response {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      const unsubscribe = subscribe(campaignId, (e) => send(wire(e)));
      const ping = setInterval(() => send(': ping\n\n'), opts.heartbeatMs ?? HEARTBEAT_MS);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        unsubscribe();
        signal.removeEventListener('abort', cleanup);
        try {
          controller.close();
        } catch {
          // already closed by the runtime
        }
      };
      if (signal.aborted) {
        cleanup();
        return;
      }
      signal.addEventListener('abort', cleanup, { once: true });
      send(`retry: ${RETRY_MS}\n: connected\n\n`);
    },
    cancel() {
      cleanup();
    }
  });
  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Don't let a proxy buffer the stream.
      'x-accel-buffering': 'no'
    }
  });
}
