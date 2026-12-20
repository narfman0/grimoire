// Pack loader. Historically walked ./content-packs/ AND $GRIMOIRE_PACKS_DIR
// at server boot. The non-SRD half has moved to user-owned homebrew imported
// via POST /api/homebrew/import (see docs/content-distribution.md); this
// loader's only remaining responsibility is seeding the in-repo SRD pack on
// first boot of a fresh database.
//
// `loadAllPacks` is retained as a deprecated entry point — engine tests still
// reach for the old walk-everything semantics in places. New callers should
// use `seedSrdIfMissing` instead.

import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { logger } from '$lib/server/logger';
import { invalidateContentCache } from './cache';
import { type PackMeta, type ContentRowFile } from './schemas';
import { enumeratePackRows, findPackDirs, readPackMeta } from './pack-walk';

const DEFAULT_REPO_PACKS_DIR = './content-packs';

/** A row's `data` is "skeleton" when it contributes nothing to the rules
 *  engine — no activities, features, modifiers, or triggers. Display-only
 *  fields (name, school, range, description, etc.) don't count. */
export function isSkeletonData(data: Record<string, unknown>): boolean {
  const arr = (v: unknown) => Array.isArray(v) && v.length > 0;
  // `activations` and `choices` are rules too: a row that is only a choice
  // slot (Weapon Mastery's weaponMasteries) or a toggle must still be able
  // to replace an older row, or the guard silently pins the stale version.
  const obj = (v: unknown) => !!v && typeof v === 'object' && Object.keys(v as object).length > 0;
  return !(
    arr(data.activities) ||
    arr(data.features) ||
    arr(data.modifiers) ||
    arr(data.triggers) ||
    arr(data.activations) ||
    obj(data.choices)
  );
}

interface LoaderResult {
  packsLoaded: number;
  rowsLoaded: number;
  warnings: number;
  errors: number;
}

interface PackContext {
  rootDir: string;
  meta: PackMeta;
  rowsSeen: Set<string>; // `${kind}/${slug}@${version}` for orphan detection
  authorUserId: string | null; // resolved from meta.author → users.id; null when no match
}

/**
 * Walk every pack directory under the repo's `./content-packs/` and load
 * them. Historically also walked `$GRIMOIRE_PACKS_DIR` — that has been
 * removed; non-SRD content now flows through `/api/homebrew/import`.
 *
 * @deprecated Use `seedSrdIfMissing` for the boot-time SRD seed. This entry
 * point is preserved for test code that pre-dates the split.
 */
export async function loadAllPacks(): Promise<LoaderResult> {
  return loadFromRoots([DEFAULT_REPO_PACKS_DIR]);
}

/**
 * Seed the in-repo SRD pack on boot. Always runs the full load so that
 * pack JSON edits propagate to the DB without manual surgery. Per-row
 * upserts make repeated calls safe.
 *
 * This is the replacement for `loadAllPacks` at server boot. Non-SRD
 * content (the old GRIMOIRE_PACKS_DIR path) now flows through
 * `/api/homebrew/import` — see docs/content-distribution.md.
 */
export async function seedSrdIfMissing(): Promise<{ loaded: number; skipped: boolean }> {
  // Always run the full load — the per-row upsert logic in loadPack is
  // idempotent for unchanged rows and updates data/name when the JSON
  // on disk differs from what's in the DB. This lets pack JSON edits
  // (trigger event renames, stat corrections, etc.) propagate to prod
  // without manual DB surgery.
  const result = await loadFromRoots([DEFAULT_REPO_PACKS_DIR]);
  return { loaded: result.rowsLoaded, skipped: false };
}

async function loadFromRoots(roots: string[]): Promise<LoaderResult> {
  const packDirs: string[] = [];
  for (const root of roots) {
    packDirs.push(...(await findPackDirs(root)));
  }

  // Read all metas first so we can sort by slug deterministically.
  const metas: Array<{ dir: string; meta: PackMeta }> = [];
  for (const dir of packDirs) {
    try {
      const meta = await readPackMeta(dir);
      // 'homebrew' is reserved for the in-app user-authored content path
      // (see drizzle/0009 — synthetic pack row seeded at migration time).
      // Refuse any on-disk pack claiming that slug so user rows aren't
      // overwritten or orphan-warned by a same-named filesystem pack.
      if (meta.slug === 'homebrew') {
        logger.warn({ dir }, "ignoring on-disk pack — slug 'homebrew' is reserved for in-app authored content");
        continue;
      }
      metas.push({ dir, meta });
    } catch (err) {
      logger.error({ err, dir }, 'failed to read meta.json');
    }
  }
  metas.sort((a, b) => a.meta.slug.localeCompare(b.meta.slug));

  // Resolve pack author names → user IDs in one query so the loader can stamp
  // ownerUserId on content rows. Packs without a matching user get null.
  const authorNames = [
    ...new Set(metas.map((m) => m.meta.author).filter((a): a is string => !!a))
  ];
  const authorMap = new Map<string, string>(); // username → users.id
  if (authorNames.length > 0) {
    const userRows = await db
      .select({ id: schema.users.id, username: schema.users.username })
      .from(schema.users)
      .where(inArray(schema.users.username, authorNames));
    for (const r of userRows) authorMap.set(r.username, r.id);
  }

  const result: LoaderResult = { packsLoaded: 0, rowsLoaded: 0, warnings: 0, errors: 0 };
  for (const { dir, meta } of metas) {
    const authorUserId = meta.author ? (authorMap.get(meta.author) ?? null) : null;
    try {
      const stats = await loadPack({ rootDir: dir, meta, rowsSeen: new Set(), authorUserId });
      result.packsLoaded += 1;
      result.rowsLoaded += stats.rowsLoaded;
      result.warnings += stats.warnings;
    } catch (err) {
      result.errors += 1;
      logger.error({ err, pack: meta.slug }, 'pack load failed');
    }
  }

  // Seeding/reloading packs rewrites content rows — flush the lookup cache.
  invalidateContentCache();

  logger.info(
    { packsLoaded: result.packsLoaded, rowsLoaded: result.rowsLoaded, warnings: result.warnings, errors: result.errors },
    'content layer ready'
  );
  return result;
}

interface PackStats {
  rowsLoaded: number;
  warnings: number;
}

async function loadPack(ctx: PackContext): Promise<PackStats> {
  const started = Date.now();
  const stats: PackStats = { rowsLoaded: 0, warnings: 0 };

  // Per-pack txn: a malformed file rolls back THIS pack only.
  // better-sqlite3's drizzle adapter exposes the sync transaction; since the
  // file walk is async we collect rows first, then commit synchronously.
  const enumerated = await enumeratePackRows(ctx.rootDir);
  if (enumerated.errors.length > 0) {
    const first = enumerated.errors[0];
    throw new Error(`pack=${ctx.meta.slug} file=${first.sourceFile}: ${first.message}`);
  }
  const rows: Array<{ row: ContentRowFile; sourceFile: string }> = enumerated.rows;

  // Upsert packs row first, then content rows, all in one txn.
  const now = new Date();
  db.transaction((tx) => {
    // SRD-style packs loaded from disk are CC-BY public; non-SRD on-disk
    // packs (test fixtures, dev imports) default to private. The post-M1.5
    // `packs.visibility` column lets us reflect that distinction.
    const onDiskVisibility = ctx.meta.slug.startsWith('srd-') ? 'public' : 'private';
    tx.insert(schema.packs)
      .values({
        slug: ctx.meta.slug,
        name: ctx.meta.name,
        version: ctx.meta.version,
        defaultSource: ctx.meta.default_source,
        loadedAt: now,
        author: ctx.meta.author ?? null,
        edition: ctx.meta.edition ?? null,
        ownerUserId: ctx.authorUserId,
        visibility: onDiskVisibility,
        createdAt: now,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: schema.packs.slug,
        set: {
          name: ctx.meta.name,
          version: ctx.meta.version,
          defaultSource: ctx.meta.default_source,
          loadedAt: now,
          author: ctx.meta.author ?? null,
          edition: ctx.meta.edition ?? null,
          ownerUserId: ctx.authorUserId,
          updatedAt: now
        }
      })
      .run();

    for (const { row, sourceFile } of rows) {
      const identityKey = `${row.kind}/${row.slug}@${row.version}`;
      ctx.rowsSeen.add(identityKey);

      const existing = tx
        .select({
          id: schema.content.id,
          name: schema.content.name,
          data: schema.content.data,
          source: schema.content.source,
          packSlug: schema.content.packSlug,
          ownerUserId: schema.content.ownerUserId,
          publishedAt: schema.content.publishedAt,
          visibility: schema.content.visibility
        })
        .from(schema.content)
        .where(
          and(
            eq(schema.content.kind, row.kind),
            eq(schema.content.slug, row.slug),
            eq(schema.content.version, row.version),
            row.scope_id == null
              ? sql`${schema.content.scopeId} IS NULL`
              : eq(schema.content.scopeId, row.scope_id)
          )
        )
        .limit(1)
        .all();

      const incomingData = JSON.stringify(row.data);
      const incomingSource = row.source ?? ctx.meta.default_source;

      if (existing.length === 0) {
        tx.insert(schema.content)
          .values({
            id: crypto.randomUUID(),
            kind: row.kind,
            slug: row.slug,
            version: row.version,
            source: incomingSource,
            scopeId: row.scope_id ?? null,
            ownerUserId: ctx.authorUserId,
            packSlug: ctx.meta.slug,
            name: row.name,
            data: incomingData,
            createdAt: now,
            updatedAt: now,
            publishedAt: now,
            visibility: 'unlisted'
          })
          .run();
        stats.rowsLoaded += 1;
      } else {
        const prev = existing[0];
        // A pack row must be published and unlisted. A row a homebrew import
        // created first is a private draft; when the pack takes it over, the
        // draft state would hide it from every character's lookup (pickRow
        // skips unpublished rows for non-owners), so it is fixed on every
        // branch below, even when the row is otherwise unchanged.
        const publishFix =
          prev.publishedAt == null || prev.visibility === 'private'
            ? {
                publishedAt: prev.publishedAt ?? now,
                visibility: prev.visibility === 'private' ? 'unlisted' : prev.visibility
              }
            : {};
        const unchanged =
          prev.name === row.name && prev.data === incomingData && prev.source === incomingSource;
        if (unchanged) {
          // Still stamp ownerUserId if it changed (e.g. user account created after first load).
          if (prev.ownerUserId !== ctx.authorUserId || Object.keys(publishFix).length > 0) {
            tx.update(schema.content)
              .set({ ownerUserId: ctx.authorUserId, ...publishFix })
              .where(eq(schema.content.id, prev.id))
              .run();
          }
          stats.rowsLoaded += 1;
          continue;
        }

        // Skeleton-shadow guard: don't let a partially-transcribed override
        // wipe out a fully-populated row. If the incoming row contributes no
        // rules (empty activities/features/modifiers/triggers) and the
        // existing row does, keep the existing one. Lets users fill in
        // grimoire-packs files gradually without breaking the rules engine.
        let prevData: Record<string, unknown> = {};
        try {
          prevData = JSON.parse(prev.data as string) as Record<string, unknown>;
        } catch {
          // fall through; if prev is unparseable, allow overwrite
        }
        if (isSkeletonData(row.data) && !isSkeletonData(prevData)) {
          if (Object.keys(publishFix).length > 0) {
            tx.update(schema.content).set(publishFix).where(eq(schema.content.id, prev.id)).run();
          }
          stats.rowsLoaded += 1;
          continue;
        }

        // Conditional overwrite: only if no character references this row.
        // No FK enforced — characters reference content by slug/version in
        // their JSON document. All overwrites allowed; add reference check
        // if immutability becomes a concern.
        tx.update(schema.content)
          .set({
            name: row.name,
            source: incomingSource,
            packSlug: ctx.meta.slug,
            ownerUserId: ctx.authorUserId,
            data: incomingData,
            ...publishFix
          })
          .where(eq(schema.content.id, prev.id))
          .run();
        stats.rowsLoaded += 1;
        if (prev.packSlug !== ctx.meta.slug) {
          logger.warn({ pack: ctx.meta.slug, row: identityKey, previousPack: prev.packSlug }, 'pack took over row from another pack');
          stats.warnings += 1;
        }
      }
    }

    // Orphan detection: DB rows from this pack not seen on disk.
    const allDbRows = tx
      .select({
        kind: schema.content.kind,
        slug: schema.content.slug,
        version: schema.content.version
      })
      .from(schema.content)
      .where(eq(schema.content.packSlug, ctx.meta.slug))
      .all();
    for (const r of allDbRows) {
      const key = `${r.kind}/${r.slug}@${r.version}`;
      if (!ctx.rowsSeen.has(key)) {
        logger.warn({ pack: ctx.meta.slug, row: key }, 'orphaned row detected — present in DB but missing from disk');
        stats.warnings += 1;
      }
    }
  });

  const elapsed = Date.now() - started;
  logger.info({ pack: ctx.meta.slug, rowsLoaded: stats.rowsLoaded, warnings: stats.warnings, elapsedMs: elapsed }, 'pack loaded');
  return stats;
}
