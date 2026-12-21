// GET /api/characters/[id]/content — the sheet's on-demand content top-up.
// Same scope as the page (owner + the given campaign's grants), same
// audience as viewing the character.

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedContent,
  seedContentGrant,
  seedMinimumContent,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { GET } from '../+server';

type Db = ReturnType<typeof setupTestDb>;

const user = (id: string, isAdmin = false) => ({
  id,
  username: `u-${id.slice(0, 4)}`,
  isAdmin,
  email: null,
  emailVerified: false
});

async function fixture(db: Db) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const owner = await seedUser(db, { username: 'owner' });
  const mate = await seedUser(db, { username: 'mate' });
  const stranger = await seedUser(db, { username: 'stranger' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [owner, mate] });
  const characterId = await seedCharacter(db, {
    campaignId,
    ownerUserId: owner,
    document: minCharDoc('c'),
    linkToCampaign: true
  });
  await seedContent(db, [
    { kind: 'feat', slug: 'dm-feat', ownerUserId: dmId, publishedAt: null, data: { description: 'x', tag: 'dm' } }
  ]);
  const [{ packSlug }] = await db
    .select({ packSlug: schema.content.packSlug })
    .from(schema.content)
    .limit(1);
  return { dmId, owner, mate, stranger, campaignId, characterId, packSlug };
}

async function get(
  u: ReturnType<typeof user>,
  characterId: string,
  searchParams: Record<string, string>
): Promise<Response> {
  return GET(makeEvent({ user: u, params: { id: characterId }, searchParams }) as never);
}

describe('GET /api/characters/[id]/content', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('returns whole groups, known-empty groups included', async () => {
    const { owner, characterId, campaignId } = await fixture(db);
    const res = await get(user(owner), characterId, {
      groups: 'monster/goblin,feat/nope',
      campaignId
    });
    const body = await res.json();
    expect(Object.keys(body.contentMap)).toEqual(['monster/goblin/_']);
    expect(body.contentGroups.sort()).toEqual(['feat/nope', 'monster/goblin']);
  });

  it('resolves the DM’s granted pack rows in campaign scope only', async () => {
    const { dmId, mate, characterId, campaignId, packSlug } = await fixture(db);
    const key = ['feat', 'dm-feat', dmId].join('/');
    const ask = (params: Record<string, string>) =>
      get(user(mate), characterId, { groups: 'feat/dm-feat', ...params }).then((r) => r.json());

    expect((await ask({ campaignId })).contentMap[key]).toBeUndefined();
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: packSlug });
    const body = await ask({ campaignId });
    expect(body.contentMap[key].data).toEqual({ tag: 'dm' }); // prose stripped
    // Without the campaign: owner scope, no grant.
    expect((await ask({})).contentMap[key]).toBeUndefined();
  });

  it('refuses viewers who cannot see the character, and foreign campaigns', async () => {
    const { dmId, owner, stranger, characterId, campaignId } = await fixture(db);
    await expectHttpError(get(user(stranger), characterId, { groups: 'feat/x' }), 403);

    // A campaign the character isn't in.
    const other = await seedCampaign(db, { dmId, playerIds: [owner] });
    await expectHttpError(
      get(user(owner), characterId, { groups: 'feat/x', campaignId: other.campaignId }),
      404
    );
    // Malformed group list.
    await expectHttpError(get(user(owner), characterId, { groups: 'feat', campaignId }), 400);
  });
});
