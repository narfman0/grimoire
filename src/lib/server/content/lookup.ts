// Server-side helpers for running the rules engine against DB-loaded content.
// The boot loader populates the `content` table; this builds an in-memory
// Map keyed by `${kind}/${slug}/${authorId}` for the engine's ContentLookup.

import { eq, inArray, isNull, isNotNull, sql, and, type SQL } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import {
  contentMapKey,
  lookupFromMap,
  type ContentLookup,
  type ContentRow,
  type Derived
} from '$lib/rules/types';
import {
  contentCacheGeneration,
  getCachedAuthorRows,
  getCachedPackMap,
  getCachedScopedMap,
  setCachedAuthorRows,
  setCachedPackMap,
  setCachedScopedMap
} from './cache';

type RowGroupKey = string; // `${kind}/${slug}/${ownerKey}`
export type RowCandidate = {
  kind: string;
  slug: string;
  version: number;
  source: string;
  name: string;
  data: string;
  ownerUserId: string | null;
  publishedAt: Date | null;
};

function groupKey(kind: string, slug: string, ownerUserId: string | null): RowGroupKey {
  return `${kind}\x00${slug}\x00${ownerUserId ?? ''}`;
}

/** Pick the row that satisfies a viewer's resolution rules from a group of
 *  same-(kind, slug, owner) rows.
 *
 *  - `owner` = true: viewer owns this row. Returns the highest version
 *    regardless of publishedAt so authors see their work-in-progress drafts
 *    on their own characters.
 *  - `pinnedVersion` set: that exact version if it's published. Falls back
 *    to latest published if the pin is missing/unpublished (e.g. row was
 *    deleted and the subscription is stale).
 *  - default (subscription tracking latest, or pack content): latest
 *    published row only. Drafts are invisible to non-owners.
 */
export function pickRow(
  group: RowCandidate[],
  opts: { owner?: boolean; pinnedVersion?: number | null }
): RowCandidate | undefined {
  if (group.length === 0) return undefined;
  if (opts.owner) {
    return group.reduce((a, b) => (a.version >= b.version ? a : b));
  }
  const published = group.filter((r) => r.publishedAt !== null);
  if (opts.pinnedVersion != null) {
    const exact = published.find((r) => r.version === opts.pinnedVersion);
    if (exact) return exact;
  }
  if (published.length === 0) return undefined;
  return published.reduce((a, b) => (a.version >= b.version ? a : b));
}

/**
 * Build the content lookup the rules engine uses to resolve ContentRefs.
 *
 * Visibility rules for the resulting map:
 *   1. Always: every global pack row (owner_user_id IS NULL) at its latest
 *      published version. Pack rows are backfilled to publishedAt=createdAt
 *      by migration 0012, so this matches "every pack row" as before.
 *   2. If `characterOwnerId` given: every row owned by that user — drafts
 *      included so authors see their unpublished WIP on their own characters.
 *   3. Plus: every row owned by any author that user is subscribed to via
 *      `homebrew_subscriptions`, resolved to the subscription's `pinnedVersion`
 *      (or latest published if `pinnedVersion IS NULL`).
 *   4. If `campaignId` given: every author it grants (latest published),
 *      then the rows of every pack it grants as its DM imported them —
 *      drafts and private rows included (see campaignPackGrantScope).
 *
 * Precedence when several of these hold a row for the same (kind, slug):
 *   - A ref stamped with `authorUserId` resolves to that author's row.
 *   - An un-stamped ref resolves to the global row (SRD) when one exists;
 *     otherwise to the first owner row in map order: the character owner's
 *     own rows, then subscriptions and author grants by author id, each
 *     author's rows in rowid order, then
 *     the DM's granted pack rows. So a player's own homebrew of a slug beats
 *     the DM's granted row of that slug, deliberately: it only exists
 *     because the player made it for this character.
 *   - For the very same (kind, slug, author) key, the earlier source keeps
 *     its pick: a subscription pinned to v1 of the DM's row stays on v1
 *     rather than jumping to the DM's latest draft via the pack grant.
 *
 * `campaignId` is the campaign the character is being viewed or played in.
 * Callers with no campaign context use the character's first linked
 * campaign (`defaultCampaignFor`), so a sheet opened outside any campaign
 * still resolves what its campaign shares.
 *
 * Resolution: a ContentRef with `authorUserId` set hits the exact owner's
 * row first; if absent the lookup falls back to the global (null-author)
 * key so a character that references a slug without an author hint (legacy
 * documents, SRD content) still resolves.
 *
 * Other users' homebrew that isn't owned or subscribed is never returned.
 */
export async function buildContentLookup(
  characterOwnerId?: string,
  campaignId?: string
): Promise<{
  lookup: ContentLookup;
  map: Record<string, ContentRow>;
  size: number;
}> {
  // Resolve which authors the owner is subscribed to + their pin state.
  // Pin is per-row (kind+slug+author), not per-author.
  let subscriptions: Array<{
    kind: string;
    slug: string;
    authorUserId: string;
    pinnedVersion: number | null;
  }> = [];
  if (characterOwnerId) {
    subscriptions = await db
      .select({
        kind: schema.homebrewSubscriptions.contentKind,
        slug: schema.homebrewSubscriptions.contentSlug,
        authorUserId: schema.homebrewSubscriptions.authorUserId,
        pinnedVersion: schema.homebrewSubscriptions.pinnedVersion
      })
      .from(schema.homebrewSubscriptions)
      .where(eq(schema.homebrewSubscriptions.userId, characterOwnerId));
  }
  const subscribedAuthors = [...new Set(subscriptions.map((s) => s.authorUserId))];

  // Campaign-level grants. Author grants: published homebrew visible to all
  // characters in the campaign regardless of whether the character owner
  // personally subscribed. Pack grants: see campaignPackGrantScope.
  let grantedAuthorIds: string[] = [];
  let packScope: PackGrantScope | null = null;
  if (campaignId) {
    const grantRows = await db
      .select({ grantKey: schema.campaignContentGrants.grantKey })
      .from(schema.campaignContentGrants)
      .where(
        and(
          eq(schema.campaignContentGrants.campaignId, campaignId),
          eq(schema.campaignContentGrants.grantType, 'author')
        )
      );
    grantedAuthorIds = grantRows.map((r) => r.grantKey);
    packScope = await campaignPackGrantScope(campaignId);
  }

  // ── Pack half (owner_user_id IS NULL) ─────────────────────────────────
  // This is the big immutable corpus (~740K of SRD JSON). It only changes
  // when packs are seeded/imported/deleted, so it's cached process-wide;
  // any content/packs mutation bumps the cache generation (see ./cache).
  let packMap = getCachedPackMap();
  if (!packMap) {
    // Capture the generation BEFORE querying so a mutation that lands
    // mid-query invalidates this result instead of being masked by it.
    const gen = contentCacheGeneration();
    const packRows = await db
      .select({
        kind: schema.content.kind,
        slug: schema.content.slug,
        version: schema.content.version,
        source: schema.content.source,
        name: schema.content.name,
        data: schema.content.data,
        ownerUserId: schema.content.ownerUserId,
        publishedAt: schema.content.publishedAt
      })
      .from(schema.content)
      .where(isNull(schema.content.ownerUserId));

    packMap = {};
    for (const [, group] of groupRows(packRows as RowCandidate[])) {
      // Pack content — latest published row (drafts can't exist on pack rows
      // in practice, but the picker treats them safely either way).
      const pick = pickRow(group, {});
      if (!pick) continue;
      packMap[contentMapKey(pick.kind, pick.slug, pick.ownerUserId)] = parseCandidate(pick);
    }
    setCachedPackMap(packMap, gen);
  }

  // ── Per-user half: owned-by-me OR owned-by-subscription OR
  //    owned-by-campaign-grant. Each author's rows come from the per-author
  //    cache (all versions, viewer-independent); the version pick below is
  //    per viewer, every call. ──────────────────────────────────────────
  const allAuthorIds = [...new Set([...subscribedAuthors, ...grantedAuthorIds])];
  // Author order = the order the single `owner = me OR owner IN (…)` query
  // this replaced returned rows in (SQLite's multi-index OR over
  // content_owner): the owner's rows first, then the other authors by id,
  // each in rowid order. It decides which owner row an un-stamped ref falls
  // back to (lookupFromMap), so it must not drift.
  const userAuthors: string[] = characterOwnerId ? [characterOwnerId] : [];
  for (const a of allAuthorIds.sort()) if (a !== characterOwnerId) userAuthors.push(a);

  // Pack keys embed ownerUserId=null and user keys embed a real owner id,
  // so spreading can't collide. A fresh object per call keeps callers from
  // mutating the shared cached map.
  const map: Record<string, ContentRow> = { ...packMap };

  if (userAuthors.length > 0) {
    // Index subscriptions by (kind, slug, author) for O(1) pin lookup.
    const subIndex = new Map<string, number | null>();
    for (const s of subscriptions) {
      subIndex.set(groupKey(s.kind, s.slug, s.authorUserId), s.pinnedVersion);
    }

    for (const author of userAuthors) {
      for (const group of await authorGroups(author)) {
        const sample = group[0];
        let pick: AuthorRow | undefined;
        if (author === characterOwnerId) {
          pick = pickRow(group, { owner: true }) as AuthorRow | undefined;
        } else {
          const pinned = subIndex.get(groupKey(sample.kind, sample.slug, author));
          pick = pickRow(group, { pinnedVersion: pinned ?? null }) as AuthorRow | undefined;
        }
        if (!pick) continue;
        map[contentMapKey(pick.kind, pick.slug, pick.ownerUserId)] = parsedRow(pick);
      }
    }
  }

  // ── Campaign pack-grant half: the DM's rows in each granted pack. Added
  //    last and only where the key is still free, so a row the character
  //    owner already resolves (their own, a subscription pin, an author
  //    grant) keeps its pick, and an un-stamped ref's owner-row fallback
  //    (lookupFromMap's prefix scan) meets the owner's rows first. ─────────
  if (packScope) {
    for (const [key, row] of Object.entries(await packGrantRows(packScope))) {
      if (!(key in map)) map[key] = row;
    }
  }

  const lookup = lookupFromMap(map);
  return { lookup, map, size: Object.keys(map).length };
}

/** Who shares which packs with a campaign: its DM(s) and the slugs of the
 *  campaign's `pack` grants. */
export interface PackGrantScope {
  dmUserIds: string[];
  packSlugs: string[];
}

/** A campaign's pack grants, resolved to the DM(s) whose imported rows they
 *  share. Null when the campaign has no pack grants or no approved DM.
 *
 *  A pack grant means "the rows of this pack as the campaign's DM imported
 *  them" — `content.owner_user_id` = the DM and `content.pack_slug` = the
 *  granted slug — at the DM's latest version, published or not and whatever
 *  their visibility: private/unpublished governs the DM's library outside
 *  the campaign; granting the pack is the DM choosing to share it inside.
 *  Rows other users imported under the same pack slug are never included,
 *  so a DM can't share someone else's private pack by granting its slug.
 *  Global (owner-less) rows such as SRD need no grant; they're always in. */
export async function campaignPackGrantScope(campaignId: string): Promise<PackGrantScope | null> {
  const grants = await db
    .select({ grantKey: schema.campaignContentGrants.grantKey })
    .from(schema.campaignContentGrants)
    .where(
      and(
        eq(schema.campaignContentGrants.campaignId, campaignId),
        eq(schema.campaignContentGrants.grantType, 'pack')
      )
    );
  if (grants.length === 0) return null;
  const dms = await db
    .select({ userId: schema.campaignMembers.userId })
    .from(schema.campaignMembers)
    .where(
      and(
        eq(schema.campaignMembers.campaignId, campaignId),
        eq(schema.campaignMembers.role, 'dm'),
        eq(schema.campaignMembers.status, 'approved')
      )
    );
  if (dms.length === 0) return null;
  return {
    dmUserIds: [...new Set(dms.map((d) => d.userId))].sort(),
    packSlugs: [...new Set(grants.map((g) => g.grantKey))].sort()
  };
}

/** SQL filter for the rows a pack-grant scope shares (pickers use it too). */
export function packGrantFilter(scope: PackGrantScope): SQL {
  return and(
    inArray(schema.content.ownerUserId, scope.dmUserIds),
    inArray(schema.content.packSlug, scope.packSlugs)
  ) as SQL;
}

/** The parsed rows a pack-grant scope shares, keyed like the lookup map, in
 *  a stable order. A DM's library can be thousands of rows, and every
 *  character in the campaign resolves against it (dashboard, encounters,
 *  vitals), so the parsed map is cached per scope under the same content
 *  generation as the global pack map. Callers must not mutate it. */
async function packGrantRows(scope: PackGrantScope): Promise<Record<string, ContentRow>> {
  const cacheKey = `${scope.dmUserIds.join(',')}|${scope.packSlugs.join(',')}`;
  const hit = getCachedScopedMap(cacheKey);
  if (hit) return hit;
  const gen = contentCacheGeneration();
  // Built from the per-author cache, so the DM's parsed rows are held once
  // whether they reach a character through a pack grant or a subscription;
  // this map only holds references. Order: by (owner, kind, slug), as the
  // `packGrantFilter` query this replaced sorted it.
  const slugs = new Set(scope.packSlugs);
  const picks: AuthorRow[] = [];
  for (const dm of scope.dmUserIds) {
    const own: AuthorRow[] = [];
    for (const group of await authorGroups(dm)) {
      const inPack = group.filter((r) => slugs.has(r.packSlug));
      // The DM's own view of their pack: latest version, drafts included.
      const pick = pickRow(inPack, { owner: true }) as AuthorRow | undefined;
      if (pick) own.push(pick);
    }
    own.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.slug, b.slug));
    picks.push(...own);
  }
  const out: Record<string, ContentRow> = {};
  for (const pick of picks) {
    out[contentMapKey(pick.kind, pick.slug, pick.ownerUserId)] = parsedRow(pick);
  }
  setCachedScopedMap(cacheKey, out, gen);
  return out;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A cached content row of one author: the pick candidate plus its pack and
 *  its parsed form, filled on first pick (most old versions never are). */
type AuthorRow = RowCandidate & { packSlug: string; parsed?: ContentRow };

/** Every row `authorUserId` owns, grouped by (kind, slug) in rowid order —
 *  viewer-independent, so cached per author under the content generation.
 *  Callers apply the per-viewer pickRow. */
async function authorGroups(authorUserId: string): Promise<AuthorRow[][]> {
  const hit = getCachedAuthorRows<AuthorRow[][]>(authorUserId);
  if (hit) return hit;
  const gen = contentCacheGeneration();
  const rows = await db
    .select({
      kind: schema.content.kind,
      slug: schema.content.slug,
      version: schema.content.version,
      source: schema.content.source,
      name: schema.content.name,
      data: schema.content.data,
      ownerUserId: schema.content.ownerUserId,
      publishedAt: schema.content.publishedAt,
      packSlug: schema.content.packSlug
    })
    .from(schema.content)
    .where(eq(schema.content.ownerUserId, authorUserId))
    .orderBy(sql`rowid`);
  const groups = [...groupRows(rows as AuthorRow[]).values()] as AuthorRow[][];
  setCachedAuthorRows(authorUserId, groups, gen);
  return groups;
}

/** Parse a cached row once; the JSON text is dropped after. The parsed row
 *  is shared by every map that picks it — callers must not mutate it. */
function parsedRow(row: AuthorRow): ContentRow {
  if (!row.parsed) {
    row.parsed = parseCandidate(row);
    row.data = '';
  }
  return row.parsed;
}

/** Group rows by (kind, slug, ownerUserId) so pickRow can apply the right
 *  per-viewer version rule to each group. */
function groupRows(rows: RowCandidate[]): Map<RowGroupKey, RowCandidate[]> {
  const groups = new Map<RowGroupKey, RowCandidate[]>();
  for (const r of rows) {
    const k = groupKey(r.kind, r.slug, r.ownerUserId);
    const list = groups.get(k);
    if (list) list.push(r);
    else groups.set(k, [r]);
  }
  return groups;
}

function parseCandidate(pick: RowCandidate): ContentRow {
  return {
    kind: pick.kind,
    slug: pick.slug,
    version: pick.version,
    source: pick.source,
    name: pick.name,
    data: JSON.parse(pick.data as string)
  };
}

/** Latest *published* version for a (kind, slug, owner) row. Used by the
 *  subscriptions UI ("Update available") and the subscribe handler (initial
 *  pin = current latest). Returns null when there's no published row yet. */
export async function latestPublishedVersion(
  kind: string,
  slug: string,
  ownerUserId: string
): Promise<number | null> {
  const [row] = await db
    .select({ version: schema.content.version })
    .from(schema.content)
    .where(
      and(
        eq(schema.content.kind, kind),
        eq(schema.content.slug, slug),
        eq(schema.content.ownerUserId, ownerUserId),
        isNotNull(schema.content.publishedAt)
      )
    )
    .orderBy(sql`${schema.content.version} desc`)
    .limit(1);
  return row?.version ?? null;
}

/** Sets aren't JSON-serializable across the SvelteKit data boundary. */
export function serializeDerived(d: Derived) {
  return {
    ...d,
    stats: {
      ...d.stats,
      resistances: [...d.stats.resistances],
      immunities: [...d.stats.immunities],
      vulnerabilities: [...d.stats.vulnerabilities]
    },
    toggles: d.toggles
  };
}
