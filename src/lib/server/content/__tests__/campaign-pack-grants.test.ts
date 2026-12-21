// Campaign pack grants in buildContentLookup: the packs a DM shares with a
// campaign resolve for every character in it, whoever owns the character.
//
// Rule (see campaignPackGrantScope): a `pack` grant shares the rows the
// campaign's DM imported under that pack slug — drafts and private rows
// included — and nothing else: not other users' rows under the same slug,
// not the DM's other packs, not other campaigns.

import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestDb } from '$lib/server/__tests__/test-db';
import { db, schema } from '$lib/server/db';
import { seedUser, seedCampaign, seedContentGrant } from '$lib/server/__tests__/fixtures';
import { buildContentLookup } from '../lookup';
import { invalidateContentCache } from '../cache';

beforeEach(() => setupTestDb());

async function seedPack(slug: string, ownerUserId: string | null): Promise<void> {
  await db
    .insert(schema.packs)
    .values({
      slug,
      name: slug,
      version: '1',
      defaultSource: slug,
      ownerUserId,
      visibility: 'private'
    })
    .onConflictDoNothing();
}

async function seedRow(opts: {
  kind?: string;
  slug: string;
  packSlug: string;
  ownerUserId: string | null;
  version?: number;
  published?: boolean;
  visibility?: string;
  tag?: string;
}): Promise<void> {
  await seedPack(opts.packSlug, opts.ownerUserId);
  await db.insert(schema.content).values({
    id: crypto.randomUUID(),
    kind: opts.kind ?? 'feat',
    slug: opts.slug,
    version: opts.version ?? 1,
    source: opts.packSlug,
    scopeId: null,
    ownerUserId: opts.ownerUserId,
    packSlug: opts.packSlug,
    name: opts.slug,
    data: JSON.stringify({ tag: opts.tag ?? opts.packSlug }),
    visibility: opts.visibility ?? 'private',
    publishedAt: opts.published ? new Date() : null
  });
  invalidateContentCache();
}

const tagOf = (row: { data: Record<string, unknown> } | undefined) =>
  row ? (row.data.tag as string) : undefined;

describe('campaign pack grants', () => {
  it('shares the DM’s private, unpublished pack rows with a player’s character', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'great-weapon-master', packSlug: 'phb', ownerUserId: dm });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });

    const { lookup } = await buildContentLookup(player, campaignId);
    expect(tagOf(lookup({ kind: 'feat', slug: 'great-weapon-master' }))).toBe('phb');
    // A ref stamped with the DM as author resolves too.
    expect(
      tagOf(lookup({ kind: 'feat', slug: 'great-weapon-master', authorUserId: dm }))
    ).toBe('phb');
  });

  it('without a grant (or outside the campaign) the DM’s rows stay private', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'sentinel', packSlug: 'phb', ownerUserId: dm });

    expect((await buildContentLookup(player, campaignId)).lookup({ kind: 'feat', slug: 'sentinel' })).toBeUndefined();

    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });
    // Another campaign of the same DM with no grant: no leak.
    const other = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    expect(
      (await buildContentLookup(player, other.campaignId)).lookup({ kind: 'feat', slug: 'sentinel' })
    ).toBeUndefined();
    // No campaign context: owner scope only.
    expect((await buildContentLookup(player)).lookup({ kind: 'feat', slug: 'sentinel' })).toBeUndefined();
  });

  it('shares only the granted packs, and only rows the DM imported', async () => {
    const dm = await seedUser(db);
    const stranger = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'in-granted', packSlug: 'phb', ownerUserId: dm });
    await seedRow({ slug: 'in-other-pack', packSlug: 'xge', ownerUserId: dm });
    // Someone else's private row filed under the same pack slug: granting the
    // slug must not share it.
    await seedRow({ slug: 'strangers', packSlug: 'phb', ownerUserId: stranger });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });

    const { lookup } = await buildContentLookup(player, campaignId);
    expect(tagOf(lookup({ kind: 'feat', slug: 'in-granted' }))).toBe('phb');
    expect(lookup({ kind: 'feat', slug: 'in-other-pack' })).toBeUndefined();
    expect(lookup({ kind: 'feat', slug: 'strangers' })).toBeUndefined();
  });

  it('a revoked grant hides the rows again', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'sentinel', packSlug: 'phb', ownerUserId: dm });
    const grantId = await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });
    expect((await buildContentLookup(player, campaignId)).lookup({ kind: 'feat', slug: 'sentinel' })).toBeDefined();

    await db.delete(schema.campaignContentGrants).where(eq(schema.campaignContentGrants.id, grantId));
    expect((await buildContentLookup(player, campaignId)).lookup({ kind: 'feat', slug: 'sentinel' })).toBeUndefined();
  });

  it('a player who is not the DM cannot share their packs by being in the campaign', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const otherPlayer = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player, otherPlayer] });
    await seedRow({ slug: 'players-feat', packSlug: 'player-pack', ownerUserId: player });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'player-pack' });

    expect(
      (await buildContentLookup(otherPlayer, campaignId)).lookup({ kind: 'feat', slug: 'players-feat' })
    ).toBeUndefined();
  });

  it('the DM’s latest version wins, drafts included', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'sentinel', packSlug: 'phb', ownerUserId: dm, version: 1, published: true, tag: 'v1' });
    await seedRow({ slug: 'sentinel', packSlug: 'phb', ownerUserId: dm, version: 2, tag: 'v2-draft' });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });

    const { lookup } = await buildContentLookup(player, campaignId);
    expect(tagOf(lookup({ kind: 'feat', slug: 'sentinel' }))).toBe('v2-draft');
  });

  it('precedence: global row, then the owner’s own row, then the DM’s granted row', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'shared', packSlug: 'srd', ownerUserId: null, published: true, tag: 'srd' });
    await seedRow({ slug: 'shared', packSlug: 'phb', ownerUserId: dm, tag: 'dm' });
    await seedRow({ slug: 'contested', packSlug: 'phb', ownerUserId: dm, tag: 'dm' });
    await seedRow({ slug: 'contested', packSlug: 'mine', ownerUserId: player, tag: 'mine' });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });

    const { lookup } = await buildContentLookup(player, campaignId);
    // Un-stamped refs: the global row first …
    expect(tagOf(lookup({ kind: 'feat', slug: 'shared' }))).toBe('srd');
    // … then the character owner's own homebrew over the DM's row.
    expect(tagOf(lookup({ kind: 'feat', slug: 'contested' }))).toBe('mine');
    // Stamped refs resolve to their author either way.
    expect(tagOf(lookup({ kind: 'feat', slug: 'shared', authorUserId: dm }))).toBe('dm');
    expect(tagOf(lookup({ kind: 'feat', slug: 'contested', authorUserId: dm }))).toBe('dm');
  });

  it('the DM’s own characters resolve exactly as before', async () => {
    const dm = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm });
    await seedRow({ slug: 'sentinel', packSlug: 'phb', ownerUserId: dm, tag: 'phb' });
    await seedRow({ slug: 'loose', packSlug: 'ungranted', ownerUserId: dm, tag: 'ungranted' });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });

    const withGrant = await buildContentLookup(dm, campaignId);
    const ownerOnly = await buildContentLookup(dm);
    expect(Object.keys(withGrant.map)).toEqual(Object.keys(ownerOnly.map));
  });

  it('a content mutation invalidates the cached grant rows', async () => {
    const dm = await seedUser(db);
    const player = await seedUser(db);
    const { campaignId } = await seedCampaign(db, { dmId: dm, playerIds: [player] });
    await seedRow({ slug: 'first', packSlug: 'phb', ownerUserId: dm });
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'phb' });
    expect((await buildContentLookup(player, campaignId)).lookup({ kind: 'feat', slug: 'second' })).toBeUndefined();

    await seedRow({ slug: 'second', packSlug: 'phb', ownerUserId: dm }); // invalidates
    expect((await buildContentLookup(player, campaignId)).lookup({ kind: 'feat', slug: 'second' })).toBeDefined();
  });
});
