// Shared load core for the two character-sheet routes:
//
//   /characters/[username]/[slug]   (campaign-agnostic; live combat auto-detected)
//   /c/[code]/character/[id]        (campaign-scoped; live combat pinned to that campaign)
//
// Each route's +page.server.ts keeps only param resolution + access checks,
// then delegates here for everything both sheets share: derive(), the
// content-picker options the sheet names, the live-encounter lookup with
// reveal-filtered participant projection, and the recent-action ids for the
// planner.

import { and, eq } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { derive } from '$lib/rules';
import type { CharacterDocument } from '$lib/rules/types';
import { buildContentLookup, serializeDerived } from '$lib/server/content/lookup';
import { contentGenerationTag } from '$lib/server/content/cache';
import {
  pickerOptions,
  resolvePickerScope,
  type PickerKind
} from '$lib/server/content/picker-options';
import { deriveWithClosure, type ContentClosure } from '$lib/server/content/closure';
import { defaultCampaignFor } from '$lib/server/vitals/apply';
import { getMembershipByCampaignId } from '$lib/server/auth/membership';
import { hpBucket, parseReveals } from '$lib/realtime/reveals';
import type { TPlanJson } from '$lib/server/api/encounter-schemas';

export interface CharacterPageCharacter {
  id: string;
  ownerUserId: string | null;
  name: string;
  slug: string | null;
  document: string | null;
  updatedAt: Date;
}

/** How the viewer reached the sheet — drives live-encounter visibility,
 *  content-grant scope, and the DM-vs-player reveal projection. */
export type CharacterPageViewer = (
  | {
      /** Campaign-scoped route: /c/[code]/character/[id]. Live encounters are
       *  restricted to this campaign; content grants resolve against it; the
       *  viewer's role comes from their membership. */
      kind: 'campaign';
      campaignId: string;
      isDM: boolean;
    }
  | {
      /** Campaign-agnostic route: /characters/[username]/[slug]. Live
       *  encounters are detected across every campaign the viewer can see
       *  (owner/admin sees all; co-members only campaigns they share, so we
       *  don't leak that a character is in a live fight elsewhere). */
      kind: 'global';
      userId: string;
      canSeeAllCampaigns: boolean;
      sharedCampaignIds: string[];
    }
) & {
  /** The viewer may edit the sheet (owner, admin, DM of a linked campaign).
   *  Editors' pickers fetch their option lists on demand; read-only viewers
   *  can't add anything. */
  canWrite: boolean;
};

export async function buildCharacterPageData(
  character: CharacterPageCharacter,
  viewer: CharacterPageViewer
) {
  const document = character.document
    ? (JSON.parse(character.document) as CharacterDocument)
    : null;

  // Locate the live encounter (if any) this character is a participant in.
  // Fetch across all campaigns, then restrict to what the viewer may see.
  // Most-recent wins if several are live (split party, etc.). Refresh
  // required if a new encounter goes live mid-session (we don't push
  // encounter-list changes yet).
  const liveEncRows = await db
    .select({
      encId: schema.encounters.id,
      encName: schema.encounters.name,
      encCreatedAt: schema.encounters.createdAt,
      campaignId: schema.encounters.campaignId,
      partId: schema.participants.id,
      partName: schema.participants.name
    })
    .from(schema.encounters)
    .innerJoin(schema.participants, eq(schema.participants.encounterId, schema.encounters.id))
    .where(
      and(
        eq(schema.encounters.status, 'live'),
        eq(schema.participants.characterId, character.id)
      )
    );
  const visibleLiveEnc =
    viewer.kind === 'campaign'
      ? liveEncRows.filter((r) => r.campaignId === viewer.campaignId)
      : viewer.canSeeAllCampaigns
        ? liveEncRows
        : liveEncRows.filter((r) => viewer.sharedCampaignIds.includes(r.campaignId));
  const liveEncMatch =
    [...visibleLiveEnc].sort((a, b) => b.encCreatedAt.getTime() - a.encCreatedAt.getTime())[0] ??
    null;

  // Content-grant scope: the campaign route always resolves against its
  // campaign; the global route uses the live encounter's campaign when one
  // exists, else the character's first linked campaign — the same default
  // the vitals route derives against — and owner scope only when unlinked.
  const contentCampaignId =
    viewer.kind === 'campaign'
      ? viewer.campaignId
      : (liveEncMatch?.campaignId ?? (await defaultCampaignFor(character.id)) ?? undefined);

  // DM-vs-player for the reveal projection below. Campaign route knows its
  // membership role; the global route resolves it against the live
  // encounter's campaign (no live encounter → player-level view).
  const isDM =
    viewer.kind === 'campaign'
      ? viewer.isDM
      : liveEncMatch
        ? (await getMembershipByCampaignId(viewer.userId, liveEncMatch.campaignId)) === 'dm'
        : false;

  // Pass the character's owner so their homebrew content rows are visible to
  // derive() — that user's homebrew wins slug collisions against any
  // pack-loaded row of the same kind/slug.
  const { lookup, map: fullContentMap } = await buildContentLookup(
    character.ownerUserId ?? undefined,
    contentCampaignId
  );
  // Ship only the content closure: the groups derive() and the sheet's
  // display helpers read, not the owner's whole library. Edits that need
  // more fetch it from GET /api/characters/[id]/content.
  let derived: ReturnType<typeof derive> | null = null;
  let closure: ContentClosure = { contentMap: {}, contentGroups: [] };
  if (document) {
    ({ derived, closure } = deriveWithClosure(document, lookup, fullContentMap));
  }

  let liveEncounter: {
    id: string;
    name: string;
    selfParticipantId: string;
    /** The live encounter's campaign — used to deep-link to the encounter
     *  page (which is still campaign-scoped). */
    campaign: { code: string; slug: string; name: string; dmUsername: string };
    /** Last-broadcast turn plan for *this* PC, loaded from participants.plan_json
     *  so the planner pre-selects on first paint (refresh-safe). null when the
     *  player has no active plan. */
    selfPlan: TPlanJson | null;
    participants: Array<{
      id: string;
      name: string;
      kind: string;
      maxHp: number | null;
      hpBucket: ReturnType<typeof hpBucket>;
      reveals: ReturnType<typeof parseReveals>;
    }>;
  } | null = null;
  if (liveEncMatch) {
    // Resolve the live encounter's campaign for the deep-link (code for the
    // API, dmUsername+slug for the new URL).
    const campRows = await db
      .select({
        code: schema.campaigns.code,
        slug: schema.campaigns.slug,
        name: schema.campaigns.name,
        dmUsername: schema.users.username
      })
      .from(schema.campaigns)
      .innerJoin(
        schema.campaignMembers,
        and(
          eq(schema.campaignMembers.campaignId, schema.campaigns.id),
          eq(schema.campaignMembers.role, 'dm')
        )
      )
      .innerJoin(schema.users, eq(schema.users.id, schema.campaignMembers.userId))
      .where(eq(schema.campaigns.id, liveEncMatch.campaignId))
      .limit(1);
    const camp = campRows[0];

    const allParticipants = await db
      .select({
        id: schema.participants.id,
        name: schema.participants.name,
        kind: schema.participants.kind,
        maxHp: schema.participants.maxHp,
        currentHp: schema.participants.currentHp,
        revealsJson: schema.participants.revealsJson,
        planJson: schema.participants.planJson
      })
      .from(schema.participants)
      .where(eq(schema.participants.encounterId, liveEncMatch.encId));

    const selfRow = allParticipants.find((p) => p.id === liveEncMatch.partId);
    let selfPlan: TPlanJson | null = null;
    if (selfRow?.planJson) {
      try {
        selfPlan = JSON.parse(selfRow.planJson) as TPlanJson;
      } catch {
        // ignore malformed plan
      }
    }

    // Project for the requester. The DM sees everything; players get the
    // same reveal-filtered shape the encounter page uses, with placeholder
    // names ("Enemy N") in initiative-stable order and HP only as a bucket
    // unless `vitals` is revealed. Self always renders fully (own PC).
    const visible = allParticipants.filter(
      (p) => isDM || p.kind === 'pc' || !parseReveals(p.revealsJson).hidden
    );
    let idx = 0;
    const projected = visible.map((p) => {
      const reveals = parseReveals(p.revealsJson);
      const isSelf = p.id === liveEncMatch.partId;
      if (isDM || isSelf || p.kind === 'pc') {
        return {
          id: p.id,
          name: p.name,
          kind: p.kind,
          maxHp: p.maxHp,
          hpBucket: hpBucket(p.currentHp, p.maxHp),
          reveals
        };
      }
      const placeholder = reveals.identity ? p.name : `Enemy ${++idx}`;
      return {
        id: p.id,
        name: placeholder,
        kind: reveals.identity ? p.kind : 'unknown',
        maxHp: reveals.vitals ? p.maxHp : null,
        hpBucket: hpBucket(p.currentHp, p.maxHp),
        reveals
      };
    });

    liveEncounter = {
      id: liveEncMatch.encId,
      name: liveEncMatch.encName,
      selfParticipantId: liveEncMatch.partId,
      campaign: {
        code: camp?.code ?? '',
        slug: camp?.slug ?? '',
        name: camp?.name ?? '',
        dmUsername: camp?.dmUsername ?? ''
      },
      selfPlan,
      participants: projected
    };
  }

  // Recent action ids for the planner's suggester (M3.6). We join action_log
  // through participants to find rows where this character acted, then keep
  // the most recent occurrence of each actionId. Cap to ~50 distinct ids
  // — enough for ordering, small enough to ship in page data.
  const logRows = await db
    .select({
      actionId: schema.actionLog.actionId,
      createdAt: schema.actionLog.createdAt
    })
    .from(schema.actionLog)
    .innerJoin(
      schema.participants,
      eq(schema.actionLog.participantId, schema.participants.id)
    )
    .where(eq(schema.participants.characterId, character.id))
    .orderBy(schema.actionLog.createdAt);
  const seenAction = new Map<string, number>();
  for (const r of logRows) {
    seenAction.set(r.actionId, r.createdAt.getTime());
  }
  const recentActionIds = [...seenAction.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50)
    .map(([id]) => id);

  const derivedOut = derived ? serializeDerived(derived) : null;
  // Every viewer gets only the options the sheet itself names (hover text
  // for owned items, feats, spells). Editors' pickers fetch their whole
  // list from GET /api/characters/[id]/options when they open.
  const pickerScope = await resolvePickerScope({
    ownerUserId: character.ownerUserId,
    campaignId: contentCampaignId
  });
  const named = stringsIn([document, derivedOut]);
  const onSheet = async <K extends PickerKind>(kind: K) =>
    pickerOptions(pickerScope, kind, { slugs: named, described: true });
  const [itemOptions, spellOptions, featOptions, subclassOptions, backgroundOptions] =
    await Promise.all([
      onSheet('item'),
      onSheet('spell'),
      onSheet('feat'),
      onSheet('subclass'),
      onSheet('background')
    ]);

  // Player name for the sheet header (the PDF's PLAYER NAME box).
  const ownerRow = character.ownerUserId
    ? (
        await db
          .select({ username: schema.users.username })
          .from(schema.users)
          .where(eq(schema.users.id, character.ownerUserId))
          .limit(1)
      )[0]
    : undefined;

  return {
    /** DM-vs-player as resolved for the reveal projection — routes fold this
     *  into their `role` return value. */
    isDM,
    data: {
      character: {
        id: character.id,
        name: character.name,
        slug: character.slug,
        updatedAt: character.updatedAt.getTime()
      },
      document,
      derived: derivedOut,
      // The content closure, so derive() can re-run client-side on every
      // edit and poll (see $lib/rules/content-closure).
      contentMap: closure.contentMap,
      contentGroups: closure.contentGroups,
      /** The campaign whose grants scope this sheet's content (null = owner
       *  scope only) — the on-demand content fetch asks for the same scope. */
      contentCampaignId: contentCampaignId ?? null,
      itemOptions,
      spellOptions,
      featOptions,
      subclassOptions,
      backgroundOptions,
      /** The viewer may edit the sheet — its pickers fetch full lists. */
      canWrite: viewer.canWrite,
      /** Changes whenever content changes server-side; the pickers' fetched
       *  lists are cached per value. */
      contentGeneration: contentGenerationTag(),
      liveEncounter,
      recentActionIds,
      ownerUsername: ownerRow?.username ?? null
    }
  };
}

/** The route-agnostic slice of page data both sheet routes ship. */
export type CharacterSheetCoreData = Awaited<
  ReturnType<typeof buildCharacterPageData>
>['data'];

/** What the shared CharacterSheetPage component consumes: the core data plus
 *  the campaign context that only the /c/[code] route provides. Each route's
 *  PageData is a structural superset of this. */
export type CharacterSheetPageData = CharacterSheetCoreData & {
  campaign?: { id: string; code: string; name: string };
};

/** Every string anywhere in `roots` — the slugs a sheet refers to. */
function stringsIn(roots: unknown[]): Set<string> {
  const out = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') out.add(v);
    else if (Array.isArray(v)) stack.push(...v);
    else if (v && typeof v === 'object') stack.push(...Object.values(v));
  }
  return out;
}
