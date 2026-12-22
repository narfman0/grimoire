// Tests for the process-level pack-content cache behind buildContentLookup
// (src/lib/server/content/cache.ts). Covers:
//  (a) two lookups for the same owner reuse the cached pack map (one DB
//      scan, one JSON.parse pass) — observable via contentCacheStats(),
//  (b) content mutations through the homebrew import / visibility routes
//      bump the generation so the next lookup rebuilds,
//  (c) transparency — cached and uncached calls resolve identical maps.

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import { seedUser } from '$lib/server/__tests__/fixtures';
import { makeEvent } from '$lib/server/__tests__/test-event';
import { buildContentLookup } from '../lookup';
import { contentCacheStats, invalidateContentCache, resetContentCache } from '../cache';
import { contentMapKey } from '$lib/rules/types';
import { POST as importPost } from '../../../../routes/api/homebrew/import/+server';
import { PUT as visibilityPut } from '../../../../routes/api/homebrew/[kind]/[slug]/visibility/+server';
import { PATCH as homebrewPatch } from '../../../../routes/api/homebrew/[kind]/[slug]/+server';

type Db = ReturnType<typeof setupTestDb>;

const userOf = (id: string, username = 'user') => ({
  id,
  username,
  isAdmin: false,
  email: null,
  emailVerified: false
});

/** Synthetic 'homebrew' pack row (drizzle/0009) — content.pack_slug FK. */
async function seedHomebrewPack(db: Db): Promise<void> {
  const now = new Date();
  await db.insert(schema.packs).values({
    slug: 'homebrew',
    name: 'Homebrew',
    version: '1',
    defaultSource: 'homebrew',
    loadedAt: now,
    visibility: 'private',
    createdAt: now
  });
}

/** A minimal global pack row (owner_user_id NULL) — the cached half. */
async function seedPackRow(db: Db, slug: string, data: Record<string, unknown> = {}): Promise<void> {
  const now = new Date();
  await db.insert(schema.content).values({
    id: crypto.randomUUID(),
    kind: 'feature',
    slug,
    version: 1,
    source: 'homebrew',
    scopeId: null,
    ownerUserId: null,
    packSlug: 'homebrew',
    name: slug,
    data: JSON.stringify(data),
    visibility: 'unlisted',
    publishedAt: now,
    createdAt: now,
    updatedAt: now
  });
}

/** A homebrew row owned by `ownerUserId` (default: published v1). */
async function seedOwnedRow(
  db: Db,
  ownerUserId: string,
  slug: string,
  opts: { version?: number; publishedAt?: Date | null; data?: Record<string, unknown> } = {}
): Promise<void> {
  const now = new Date();
  await db.insert(schema.content).values({
    id: crypto.randomUUID(),
    kind: 'feature',
    slug,
    version: opts.version ?? 1,
    source: 'homebrew',
    scopeId: null,
    ownerUserId,
    packSlug: 'homebrew',
    name: `${slug} v${opts.version ?? 1}`,
    data: JSON.stringify(opts.data ?? {}),
    visibility: 'private',
    publishedAt: opts.publishedAt === undefined ? now : opts.publishedAt,
    createdAt: now,
    updatedAt: now
  });
}

describe('buildContentLookup pack cache', () => {
  let db: Db;
  beforeEach(async () => {
    db = setupTestDb();
    await seedHomebrewPack(db);
  });

  it('second call for the same owner hits the cache instead of re-scanning pack rows', async () => {
    await seedPackRow(db, 'pack-feature-a', { features: [{ id: 'f1' }] });
    await seedPackRow(db, 'pack-feature-b');
    resetContentCache();

    const first = await buildContentLookup();
    const afterFirst = contentCacheStats();
    expect(afterFirst.misses).toBe(1);
    expect(afterFirst.hits).toBe(0);
    expect(afterFirst.cached).toBe(true);

    const second = await buildContentLookup();
    const afterSecond = contentCacheStats();
    expect(afterSecond.misses).toBe(1);
    expect(afterSecond.hits).toBe(1);

    // Transparent: identical resolution either way.
    expect(second.size).toBe(first.size);
    expect(second.map).toEqual(first.map);
    const key = contentMapKey('feature', 'pack-feature-a', null);
    expect(second.map[key]).toBeDefined();
    expect(second.lookup({ kind: 'feature', slug: 'pack-feature-a' })?.name).toBe(
      'pack-feature-a'
    );
  });

  it('cache is shared across distinct owners; per-user rows are fresh after a generation bump', async () => {
    await seedPackRow(db, 'shared-pack-row');
    const aliceId = await seedUser(db, { username: 'alice' });
    resetContentCache();

    await buildContentLookup(); // warm (anonymous)
    const { map } = await buildContentLookup(aliceId); // different owner, same pack map
    expect(contentCacheStats().hits).toBe(1);
    expect(map[contentMapKey('feature', 'shared-pack-row', null)]).toBeDefined();

    // The per-user half is cached per author under the content generation:
    // a row written behind the routes' back (no invalidation) is not seen
    // until the next write that bumps the generation.
    await seedOwnedRow(db, aliceId, 'alice-own', { publishedAt: null });
    const stale = await buildContentLookup(aliceId);
    expect(stale.map[contentMapKey('feature', 'alice-own', aliceId)]).toBeUndefined();
    invalidateContentCache();
    const again = await buildContentLookup(aliceId);
    expect(again.map[contentMapKey('feature', 'alice-own', aliceId)]).toBeDefined();
  });

  it('returned map is a fresh object per call — mutating it cannot poison the cache', async () => {
    await seedPackRow(db, 'immutable-row');
    resetContentCache();

    const first = await buildContentLookup();
    delete first.map[contentMapKey('feature', 'immutable-row', null)];

    const second = await buildContentLookup();
    expect(second.map[contentMapKey('feature', 'immutable-row', null)]).toBeDefined();
  });

  it('homebrew import invalidates the cache', async () => {
    await seedPackRow(db, 'pre-import-row');
    resetContentCache();
    await buildContentLookup(); // warm
    expect(contentCacheStats().cached).toBe(true);
    const genBefore = contentCacheStats().generation;

    const userId = await seedUser(db, { username: 'alice' });
    const res = await importPost(
      makeEvent({
        user: userOf(userId, 'alice'),
        body: {
          meta: { slug: 'my-pack', name: 'My Pack', version: '1.0', default_source: 'my-pack' },
          rows: [{ kind: 'feature', slug: 'imported', version: 1, name: 'Imported', data: {} }]
        }
      })
    );
    expect(res.status).toBe(200);

    const after = contentCacheStats();
    expect(after.generation).toBeGreaterThan(genBefore);
    expect(after.cached).toBe(false);

    // Next lookup is a rebuild, not a stale hit.
    const hitsBefore = after.hits;
    await buildContentLookup();
    const rebuilt = contentCacheStats();
    expect(rebuilt.hits).toBe(hitsBefore);
    expect(rebuilt.misses).toBeGreaterThanOrEqual(2);
  });

  it('homebrew visibility change invalidates the cache', async () => {
    resetContentCache();
    const userId = await seedUser(db, { username: 'alice' });
    const now = new Date();
    await db.insert(schema.content).values({
      id: crypto.randomUUID(),
      kind: 'feature',
      slug: 'toggle-me',
      version: 1,
      source: 'homebrew',
      scopeId: null,
      ownerUserId: userId,
      packSlug: 'homebrew',
      name: 'Toggle Me',
      data: '{}',
      visibility: 'private',
      publishedAt: null,
      createdAt: now,
      updatedAt: now
    });

    await buildContentLookup(userId); // warm the pack half
    expect(contentCacheStats().cached).toBe(true);
    const genBefore = contentCacheStats().generation;

    const res = await visibilityPut(
      makeEvent({
        user: userOf(userId, 'alice'),
        params: { kind: 'feature', slug: 'toggle-me' },
        body: { visibility: 'public' },
        method: 'PUT'
      })
    );
    expect(res.status).toBe(200);

    const after = contentCacheStats();
    expect(after.generation).toBeGreaterThan(genBefore);
    expect(after.cached).toBe(false);
  });

  it('invalidateContentCache() bumps the generation and drops the cached map', async () => {
    await seedPackRow(db, 'row-x');
    resetContentCache();
    await buildContentLookup();
    const before = contentCacheStats();
    expect(before.cached).toBe(true);

    invalidateContentCache();
    const after = contentCacheStats();
    expect(after.generation).toBe(before.generation + 1);
    expect(after.cached).toBe(false);
  });
});

describe('buildContentLookup per-author cache', () => {
  let db: Db;
  let alice: string;
  let bob: string;
  beforeEach(async () => {
    db = setupTestDb();
    await seedHomebrewPack(db);
    alice = await seedUser(db, { username: 'alice' });
    bob = await seedUser(db, { username: 'bob' });
    resetContentCache();
  });

  const subscribe = (
    userId: string,
    authorUserId: string,
    slug: string,
    pinnedVersion: number | null
  ) =>
    db.insert(schema.homebrewSubscriptions).values({
      userId,
      contentKind: 'feature',
      contentSlug: slug,
      authorUserId,
      pinnedVersion
    });

  it('an edit through the homebrew route is visible on the next lookup', async () => {
    await seedOwnedRow(db, alice, 'draft-feat', { publishedAt: null, data: { tag: 'old' } });
    const key = contentMapKey('feature', 'draft-feat', alice);
    expect((await buildContentLookup(alice)).map[key].data).toEqual({ tag: 'old' });

    const res = await homebrewPatch(
      makeEvent({
        user: userOf(alice, 'alice'),
        params: { kind: 'feature', slug: 'draft-feat' },
        body: { data: { tag: 'new' } },
        method: 'PATCH'
      })
    );
    expect(res.status).toBe(200);
    expect((await buildContentLookup(alice)).map[key].data).toEqual({ tag: 'new' });
  });

  it("a subscriber never sees another author's unpublished draft; the owner does", async () => {
    await seedOwnedRow(db, alice, 'wip', { version: 1, publishedAt: new Date(1000) });
    await seedOwnedRow(db, alice, 'wip', { version: 2, publishedAt: null });
    await seedOwnedRow(db, alice, 'secret', { publishedAt: null });
    await subscribe(bob, alice, 'wip', null);
    await subscribe(bob, alice, 'secret', null);

    // Warm the author cache as the owner first: drafts must not leak from it.
    const own = await buildContentLookup(alice);
    expect(own.map[contentMapKey('feature', 'wip', alice)].version).toBe(2);
    expect(own.map[contentMapKey('feature', 'secret', alice)]).toBeDefined();

    const sub = await buildContentLookup(bob);
    expect(sub.map[contentMapKey('feature', 'wip', alice)].version).toBe(1);
    expect(sub.map[contentMapKey('feature', 'secret', alice)]).toBeUndefined();
    expect(sub.lookup({ kind: 'feature', slug: 'secret' })).toBeUndefined();

    // The owner still sees their drafts after a subscriber hit the cache.
    const ownAgain = await buildContentLookup(alice);
    expect(ownAgain.map[contentMapKey('feature', 'wip', alice)].version).toBe(2);
  });

  it('a pinned version stays pinned while the author publishes newer ones', async () => {
    await seedOwnedRow(db, alice, 'pinned', { version: 1, publishedAt: new Date(1000) });
    await seedOwnedRow(db, alice, 'pinned', { version: 2, publishedAt: new Date(2000) });
    await seedOwnedRow(db, alice, 'pinned', { version: 3, publishedAt: new Date(3000) });
    const carol = await seedUser(db, { username: 'carol' });
    await subscribe(bob, alice, 'pinned', 2);
    await subscribe(carol, alice, 'pinned', null);

    const key = contentMapKey('feature', 'pinned', alice);
    expect((await buildContentLookup(bob)).map[key].version).toBe(2);
    expect((await buildContentLookup(carol)).map[key].version).toBe(3);
    expect((await buildContentLookup(alice)).map[key].version).toBe(3);
    expect((await buildContentLookup(bob)).map[key].version).toBe(2);
  });

  it('un-stamped refs fall back to the character owner row first, as before', async () => {
    await seedOwnedRow(db, alice, 'twin');
    await seedOwnedRow(db, bob, 'twin');
    await subscribe(bob, alice, 'twin', null);
    await buildContentLookup(alice); // warm alice's author cache first
    const { lookup, map } = await buildContentLookup(bob);
    expect(Object.keys(map).filter((k) => k.startsWith('feature/twin/'))).toEqual([
      contentMapKey('feature', 'twin', bob),
      contentMapKey('feature', 'twin', alice)
    ]);
    expect(lookup({ kind: 'feature', slug: 'twin' })).toBe(
      map[contentMapKey('feature', 'twin', bob)]
    );
  });
});
