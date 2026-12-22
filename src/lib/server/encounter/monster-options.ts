// The encounter "add monster" picker's catalog.
//
// Scope = the monsters the DM's own content lookup resolves in this campaign
// (buildContentLookup(dm, campaign)): global/SRD rows, the DM's homebrew and
// subscriptions, the campaign's author and pack grants — each at the version
// that viewer resolves. Other users' private rows are never included.
//
// The page ships only the summary fields the list renders, filters and sorts
// on; the full row (for the preview statblock) comes from
// GET /api/campaigns/[code]/monsters/[slug] on demand.

import { buildContentLookup } from '$lib/server/content/lookup';
import { contentMapKey, type ContentRow } from '$lib/rules/types';

export interface MonsterOptionSummary {
  slug: string;
  name: string;
  source: string;
  version: number;
  /** Row author; null for global (pack/SRD) rows. Identifies the row the
   *  preview fetches. */
  authorUserId: string | null;
  cr: string;
  maxHp: number | null;
  ac: number | null;
  type: string;
  size: string;
}

/** Every monster row the DM resolves in this campaign, keyed by author. */
async function dmMonsterRows(
  dmUserId: string,
  campaignId: string
): Promise<Array<{ authorUserId: string | null; row: ContentRow }>> {
  const { map } = await buildContentLookup(dmUserId, campaignId);
  const out: Array<{ authorUserId: string | null; row: ContentRow }> = [];
  for (const key in map) {
    const row = map[key];
    if (row.kind !== 'monster') continue;
    const author = key.slice(key.lastIndexOf('/') + 1);
    out.push({ authorUserId: author === '_' ? null : author, row });
  }
  return out;
}

export async function monsterOptionsFor(
  dmUserId: string,
  campaignId: string
): Promise<MonsterOptionSummary[]> {
  return (await dmMonsterRows(dmUserId, campaignId))
    .map(({ authorUserId, row }) => {
      const data = row.data as {
        cr?: string;
        hp?: { max?: number };
        ac?: number;
        type?: string;
        size?: string;
      };
      return {
        slug: row.slug,
        name: row.name,
        source: row.source,
        version: row.version,
        authorUserId,
        cr: data.cr ?? '?',
        maxHp: data.hp?.max ?? null,
        ac: data.ac ?? null,
        type: data.type ?? '',
        size: data.size ?? ''
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One monster row in the DM's scope, or null when it isn't in it. */
export async function monsterRowFor(
  dmUserId: string,
  campaignId: string,
  slug: string,
  authorUserId: string | null
): Promise<ContentRow | null> {
  const { map } = await buildContentLookup(dmUserId, campaignId);
  return map[contentMapKey('monster', slug, authorUserId)] ?? null;
}
