// Process-level cache for the immutable half of buildContentLookup: the
// parsed global pack rows (`content.owner_user_id IS NULL`). These only
// change at boot seeding, pack import/patch/delete, or admin content
// import — so re-scanning and re-JSON.parsing the whole ~740K SRD corpus
// on every lookup (which happens per character on encounter pages) is
// pure waste.
//
// Design: a single monotonically-increasing generation number. Any
// mutation of the `content` (or `packs`) tables calls
// `invalidateContentCache()`, which bumps the generation and drops the
// cached map. This is deliberately coarse — a per-user homebrew edit also
// flushes the pack cache — because correctness beats cleverness here and
// content mutations happen at human pace.
//
// Per-user rows (owned / subscribed / author-granted homebrew) are cached
// per author, viewer-independent, under the same generation; the per-viewer
// pick runs on every call. Subscriptions and grants are not content rows —
// buildContentLookup reads them fresh each call — so they need no
// invalidation. Rows a campaign pack grant shares are cached per grant
// scope (below), built from the same per-author rows.
//
// Tests: the vitest workers truncate every table between tests
// (src/lib/server/__tests__/test-db.ts), which raw-DELETEs `content`
// without going through any route. setupTestDb() calls
// `resetContentCache()` so no stale pack map leaks across tests.

import type { ContentRow } from '$lib/rules/types';

let generation = 1;
let cached: { generation: number; map: Record<string, ContentRow> } | null = null;
// Scoped maps: the parsed rows a campaign pack grant shares (a DM's pack
// library — thousands of rows, re-read for every character in the campaign
// on every dashboard/encounter load). Same generation rule as the pack map;
// keyed by the grant scope, capped so stale scopes can't pile up.
const SCOPED_MAX = 32;
const scoped = new Map<string, { generation: number; map: Record<string, ContentRow> }>();

// Per-author rows: every content row one owner_user_id holds, parsed on
// first pick (see lookup.ts `authorGroups`). Viewer-independent — the
// per-viewer version pick (owner drafts, subscription pins, published-only)
// runs on every call — so one entry serves every character that can see
// that author. Same generation rule; bounded by the content table itself,
// capped so a long tail of rarely-seen authors can't pile up.
const AUTHOR_MAX = 64;
const authorRows = new Map<string, { generation: number; value: unknown }>();

let hits = 0;
let misses = 0;

/** Current generation. Capture BEFORE querying the DB and pass it to
 *  `setCachedPackMap` so an invalidation that lands mid-query wins over
 *  the (now potentially stale) query result. */
export function contentCacheGeneration(): number {
  return generation;
}

// Distinguishes this process's generations from a previous boot's, so a
// page loaded before a restart can't mistake a reused number for its own.
const BOOT_ID = Math.random().toString(36).slice(2, 10);

/** The generation as an opaque tag for clients: it changes whenever
 *  content (or packs) change, so a client cache keyed by it — the sheet's
 *  picker option lists — drops stale lists on the next page load. */
export function contentGenerationTag(): string {
  return `${BOOT_ID}.${generation}`;
}

/** Bump the generation and drop the cached pack map. Call from every code
 *  path that mutates the `content` or `packs` tables. */
export function invalidateContentCache(): void {
  generation += 1;
  cached = null;
  scoped.clear();
  authorRows.clear();
}

/** Full reset for tests: invalidate + zero the hit/miss counters. Wired
 *  into setupTestDb() so per-test table truncation can't leak a stale
 *  pack map into the next test. */
export function resetContentCache(): void {
  invalidateContentCache();
  hits = 0;
  misses = 0;
}

/** The cached parsed pack map, or null when absent/stale. Updates
 *  hit/miss stats as a side effect. */
export function getCachedPackMap(): Record<string, ContentRow> | null {
  if (cached && cached.generation === generation) {
    hits += 1;
    return cached.map;
  }
  misses += 1;
  return null;
}

/** Store a freshly-built pack map. `generationAtRead` must be the value
 *  of `contentCacheGeneration()` captured before the DB query that
 *  produced `map`; if an invalidation happened in between, the store is
 *  silently skipped so the next lookup rebuilds. */
export function setCachedPackMap(
  map: Record<string, ContentRow>,
  generationAtRead: number
): void {
  if (generationAtRead !== generation) return;
  cached = { generation, map };
}

export function getCachedScopedMap(key: string): Record<string, ContentRow> | null {
  const hit = scoped.get(key);
  if (hit && hit.generation === generation) return hit.map;
  if (hit) scoped.delete(key);
  return null;
}

export function setCachedScopedMap(
  key: string,
  map: Record<string, ContentRow>,
  generationAtRead: number
): void {
  if (generationAtRead !== generation) return;
  if (scoped.size >= SCOPED_MAX) scoped.delete(scoped.keys().next().value as string);
  scoped.set(key, { generation, map });
}

export function getCachedAuthorRows<T>(authorUserId: string): T | null {
  const hit = authorRows.get(authorUserId);
  if (!hit) return null;
  authorRows.delete(authorUserId);
  if (hit.generation !== generation) return null;
  authorRows.set(authorUserId, hit); // most recently used last
  return hit.value as T;
}

export function setCachedAuthorRows<T>(
  authorUserId: string,
  value: T,
  generationAtRead: number
): void {
  if (generationAtRead !== generation) return;
  authorRows.delete(authorUserId);
  if (authorRows.size >= AUTHOR_MAX) authorRows.delete(authorRows.keys().next().value as string);
  authorRows.set(authorUserId, { generation, value });
}

/** Observability hook for tests and debugging. */
export function contentCacheStats(): {
  hits: number;
  misses: number;
  generation: number;
  cached: boolean;
} {
  return { hits, misses, generation, cached: cached !== null };
}
