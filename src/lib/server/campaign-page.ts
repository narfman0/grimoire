// Shared load core for the two campaign overview routes:
//
//   /c/[code]                          (code-scoped)
//   /campaigns/[dmUsername]/[slug]     (named URL)
//
// Each route's +page.server.ts keeps only param resolution + membership
// checks (including the pending/rejected early return, built on EMPTY_CAMPAIGN_PAGE),
// then delegates here for everything both pages share: the character list,
// creation-form picker options, notes, content grants, and member rosters.

import { and, eq, inArray, isNotNull, isNull, ne, or, type SQL } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { campaignPackGrantScope, packGrantFilter } from '$lib/server/content/lookup';
import { getCampaignPermissions, PERMISSIVE_DEFAULTS } from '$lib/server/auth/campaign-permissions';
import { getSpectatorToken } from '$lib/server/spectator-token';

/** Placeholder page data for the pending/rejected membership status view —
 *  same shape as buildCampaignPageData's result, but empty. */
export const EMPTY_CAMPAIGN_PAGE = {
  grants: [] as { id: string; grantType: 'pack' | 'author'; grantKey: string; label: string }[],
  availablePacks: [] as { slug: string; name: string }[],
  permissions: { ...PERMISSIVE_DEFAULTS },
  campaignMembers: [] as { id: string; username: string; role: string }[],
  notes: [] as { id: string; title: string; body: string; updatedAt: number }[],
  characters: [] as { id: string; campaignId: string | null; ownerUserId: string | null; ownerUsername: string | null; slug: string | null; name: string; hasDocument: boolean; descLine: string; totalLevel: number; portrait: string | undefined; updatedAt: number }[],
  linkableCharacters: [] as { id: string; name: string; descLine: string }[],
  speciesOptions: [] as { slug: string; name: string; source: string }[],
  classOptions: [] as { slug: string; name: string; source: string; hitDie: number }[],
  backgroundOptions: [] as { slug: string; name: string; source: string; abilityChoices: string[]; skillProficiencies: string[] }[],
  subclassOptions: [] as { slug: string; name: string; source: string; parentClass: string }[],
  pendingMembers: [] as { userId: string; username: string; requestedAt: number }[],
  /** DM-only: the current spectator link token (null for players, or when
   *  no link has been issued). */
  spectatorToken: null as string | null,
};

export async function buildCampaignPageData(
  user: { id: string },
  campaign: { id: string },
  role: string
) {
  // Characters linked to this campaign via the M:N join table. Post-Phase 1
  // a character can be linked to N campaigns; the JOIN replaces the old
  // direct .where(characters.campaignId = ...) scan. leftJoin users so
  // legacy NULL-owner characters still list (they just have no sheet URL).
  const characterRows = await db
    .select({
      id: schema.characters.id,
      campaignId: schema.characters.campaignId,
      ownerUserId: schema.characters.ownerUserId,
      ownerUsername: schema.users.username,
      slug: schema.characters.slug,
      name: schema.characters.name,
      document: schema.characters.document,
      updatedAt: schema.characters.updatedAt
    })
    .from(schema.characters)
    .innerJoin(
      schema.campaignCharacters,
      eq(schema.campaignCharacters.characterId, schema.characters.id)
    )
    .leftJoin(schema.users, eq(schema.users.id, schema.characters.ownerUserId))
    .where(eq(schema.campaignCharacters.campaignId, campaign.id));

  // Creation-form pickers: what a new character of this viewer's would
  // resolve in this campaign (see buildContentLookup) — global rows, the
  // viewer's own homebrew, authors they subscribe to, published rows of
  // granted authors, and the packs the DM shares. Never other users'
  // private rows.
  const visible = await creationPickerFilter(user.id, campaign.id);
  const speciesRows = await db
    .select({
      slug: schema.content.slug,
      name: schema.content.name,
      source: schema.content.source,
      data: schema.content.data
    })
    .from(schema.content)
    .where(and(eq(schema.content.kind, 'species'), visible));

  const classRows = await db
    .select({
      slug: schema.content.slug,
      name: schema.content.name,
      source: schema.content.source,
      data: schema.content.data
    })
    .from(schema.content)
    .where(and(eq(schema.content.kind, 'class'), visible));

  const backgroundRows = await db
    .select({
      slug: schema.content.slug,
      name: schema.content.name,
      source: schema.content.source,
      data: schema.content.data
    })
    .from(schema.content)
    .where(and(eq(schema.content.kind, 'background'), visible));

  const subclassRows = await db
    .select({
      slug: schema.content.slug,
      name: schema.content.name,
      source: schema.content.source,
      data: schema.content.data
    })
    .from(schema.content)
    .where(and(eq(schema.content.kind, 'subclass'), visible));

  const noteRows = await db
    .select()
    .from(schema.notes)
    .where(eq(schema.notes.campaignId, campaign.id));

  // Content grants (DM-managed): which packs and authors are enabled for this campaign.
  const grantRows = await db
    .select()
    .from(schema.campaignContentGrants)
    .where(eq(schema.campaignContentGrants.campaignId, campaign.id));

  // Packs the DM can share: the ones they imported rows into. A pack grant
  // shares the DM's own rows of that pack (campaignPackGrantScope), so
  // anyone else's pack — or the always-visible SRD — would share nothing.
  // The synthetic 'homebrew' bucket stays out, as before.
  const availablePackRows =
    role === 'dm'
      ? await db
          .selectDistinct({ slug: schema.packs.slug, name: schema.packs.name })
          .from(schema.packs)
          .innerJoin(schema.content, eq(schema.content.packSlug, schema.packs.slug))
          .where(and(ne(schema.packs.slug, 'homebrew'), eq(schema.content.ownerUserId, user.id)))
          .orderBy(schema.packs.name)
      : [];

  // All approved campaign members with usernames — feeds both the author grant
  // dropdown and the username resolution for existing grants.
  const memberUserRows: { id: string; username: string; role: string }[] = await db
    .select({
      id: schema.users.id,
      username: schema.users.username,
      role: schema.campaignMembers.role
    })
    .from(schema.campaignMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.campaignMembers.userId))
    .where(
      and(
        eq(schema.campaignMembers.campaignId, campaign.id),
        eq(schema.campaignMembers.status, 'approved')
      )
    );

  // Pending join requests — shown to DM only.
  const pendingMemberRows =
    role === 'dm'
      ? await db
          .select({
            userId: schema.campaignMembers.userId,
            username: schema.users.username,
            requestedAt: schema.campaignMembers.joinedAt
          })
          .from(schema.campaignMembers)
          .innerJoin(schema.users, eq(schema.users.id, schema.campaignMembers.userId))
          .where(
            and(
              eq(schema.campaignMembers.campaignId, campaign.id),
              eq(schema.campaignMembers.status, 'pending')
            )
          )
      : [];

  const authorUsernameMap = new Map(memberUserRows.map((u) => [u.id, u.username]));
  // Also resolve any granted authors who may no longer be members.
  const grantedAuthorIds = grantRows
    .filter((g) => g.grantType === 'author' && !authorUsernameMap.has(g.grantKey))
    .map((g) => g.grantKey);
  if (grantedAuthorIds.length > 0) {
    const extra = await db
      .select({ id: schema.users.id, username: schema.users.username })
      .from(schema.users)
      .where(inArray(schema.users.id, grantedAuthorIds));
    for (const u of extra) authorUsernameMap.set(u.id, u.username);
  }

  // Phase 4: list of user-owned characters that AREN'T already linked to
  // this campaign — feeds the "+ link existing" picker. Subquery filter:
  // owned by current user, id not in this campaign's join rows.
  const linkedIdsRows = await db
    .select({ id: schema.campaignCharacters.characterId })
    .from(schema.campaignCharacters)
    .where(eq(schema.campaignCharacters.campaignId, campaign.id));
  const linkedIds = new Set(linkedIdsRows.map((r) => r.id));
  const myCharRows = await db
    .select({
      id: schema.characters.id,
      name: schema.characters.name,
      document: schema.characters.document
    })
    .from(schema.characters)
    .where(eq(schema.characters.ownerUserId, user.id));
  const linkableCharacters = myCharRows
    .filter((c) => !linkedIds.has(c.id))
    .map((c) => {
      let descLine = '';
      if (c.document) {
        try {
          const doc = JSON.parse(c.document) as {
            classes?: Array<{ slug?: string; level?: number }>;
            species?: { slug?: string };
          };
          const cls = (doc.classes ?? [])
            .map((k) => `${k.slug ?? '?'} ${k.level ?? '?'}`)
            .join(', ');
          descLine = `${doc.species?.slug ?? 'unknown'} — ${cls}`;
        } catch {
          // ignore
        }
      }
      return { id: c.id, name: c.name, descLine };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    /** Effective table permissions. DM-only in the UI, but harmless to ship
     *  to players — knowing whether you're allowed to roll for a friend is
     *  not a secret, and the server is the boundary either way. */
    permissions: await getCampaignPermissions(campaign.id),
    /** The spectator link is a credential — only the DM gets it. */
    spectatorToken: role === 'dm' ? await getSpectatorToken(campaign.id) : null,
    pendingMembers: pendingMemberRows.map((r) => ({
      userId: r.userId,
      username: r.username,
      requestedAt: r.requestedAt.getTime()
    })),
    grants: grantRows.map((g) => ({
      id: g.id,
      grantType: g.grantType as 'pack' | 'author',
      grantKey: g.grantKey,
      label: g.grantType === 'author' ? (authorUsernameMap.get(g.grantKey) ?? g.grantKey) : g.grantKey
    })),
    availablePacks: availablePackRows,
    campaignMembers: memberUserRows,
    notes: noteRows
      .map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        updatedAt: n.updatedAt.getTime()
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt),
    characters: characterRows.map((r): typeof EMPTY_CAMPAIGN_PAGE.characters[number] => {
      let descLine = '';
      let totalLevel = 0;
      let portrait: string | undefined;
      if (r.document) {
        try {
          const doc = JSON.parse(r.document) as {
            classes?: Array<{ slug?: string; level?: number; subclass?: string }>;
            species?: { slug?: string };
            portrait?: string;
          };
          const cls = (doc.classes ?? [])
            .map((k) => `${k.slug ?? '?'}${k.subclass ? ` (${k.subclass})` : ''} ${k.level ?? '?'}`)
            .join(', ');
          descLine = `${doc.species?.slug ?? 'unknown'} — ${cls}`;
          totalLevel = (doc.classes ?? []).reduce((s, k) => s + (k.level ?? 0), 0);
          portrait = doc.portrait;
        } catch {
          // ignore
        }
      }
      return {
        id: r.id,
        campaignId: r.campaignId,
        ownerUserId: r.ownerUserId,
        ownerUsername: r.ownerUsername,
        slug: r.slug,
        name: r.name,
        hasDocument: r.document != null,
        descLine,
        totalLevel,
        portrait,
        updatedAt: r.updatedAt.getTime()
      };
    }),
    linkableCharacters,
    speciesOptions: speciesRows.map((r) => ({
      slug: r.slug,
      name: r.name,
      source: r.source
    })),
    classOptions: classRows.map((r) => ({
      slug: r.slug,
      name: r.name,
      source: r.source,
      hitDie: (JSON.parse(r.data as string) as { hitDie?: number }).hitDie ?? 8
    })),
    backgroundOptions: backgroundRows.map((r) => {
      const data = JSON.parse(r.data as string) as {
        abilityChoices?: string[];
        skillProficiencies?: string[];
      };
      return {
        slug: r.slug,
        name: r.name,
        source: r.source,
        abilityChoices: data.abilityChoices ?? [],
        skillProficiencies: data.skillProficiencies ?? []
      };
    }),
    subclassOptions: subclassRows.map((r) => {
      const data = JSON.parse(r.data as string) as { parentClass?: string };
      return {
        slug: r.slug,
        name: r.name,
        source: r.source,
        parentClass: data.parentClass ?? ''
      };
    })
  };
}

/** The route-agnostic slice of page data both campaign overview routes ship. */
export type CampaignPageCoreData = Awaited<ReturnType<typeof buildCampaignPageData>>;

/** What the shared CampaignPage component consumes: the core data plus the
 *  route-provided campaign context, viewer, role, and membership status.
 *  Each route's PageData is a structural superset of this (the campaign
 *  object may carry extra keys like dmUsername/slug — the route-specific
 *  links are built by the wrappers). */
export type CampaignPageData = CampaignPageCoreData & {
  campaign: { code: string; name: string };
  user: { id: string; username: string };
  role: string;
  pending: boolean;
  rejected: boolean;
};

/** Content visible to `userId`'s characters in `campaignId` — the picker
 *  counterpart of buildContentLookup's scope. */
async function creationPickerFilter(userId: string, campaignId: string): Promise<SQL> {
  const subs = await db
    .select({ authorUserId: schema.homebrewSubscriptions.authorUserId })
    .from(schema.homebrewSubscriptions)
    .where(eq(schema.homebrewSubscriptions.userId, userId));
  const authorGrants = await db
    .select({ grantKey: schema.campaignContentGrants.grantKey })
    .from(schema.campaignContentGrants)
    .where(
      and(
        eq(schema.campaignContentGrants.campaignId, campaignId),
        eq(schema.campaignContentGrants.grantType, 'author')
      )
    );
  const clauses: SQL[] = [isNull(schema.content.ownerUserId), eq(schema.content.ownerUserId, userId)];
  const subscribed = [...new Set(subs.map((r) => r.authorUserId))];
  if (subscribed.length > 0) clauses.push(inArray(schema.content.ownerUserId, subscribed));
  const granted = [...new Set(authorGrants.map((r) => r.grantKey))];
  if (granted.length > 0) {
    clauses.push(
      and(inArray(schema.content.ownerUserId, granted), isNotNull(schema.content.publishedAt)) as SQL
    );
  }
  const packScope = await campaignPackGrantScope(campaignId);
  if (packScope) clauses.push(packGrantFilter(packScope));
  return or(...clauses) as SQL;
}
