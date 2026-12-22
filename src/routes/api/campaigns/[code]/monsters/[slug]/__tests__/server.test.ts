import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '$lib/server/__tests__/test-db';
import { seedUser, seedCampaign, seedContent, seedContentGrant } from '$lib/server/__tests__/fixtures';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { GET } from '../+server';

type Db = ReturnType<typeof setupTestDb>;

const CODE = 'ABCDEF';
const asUser = (id: string, username = 'user') => ({
  id,
  username,
  isAdmin: false,
  email: null,
  emailVerified: false
});
const monster = (name: string) => ({ name, cr: '1', hp: { max: 7 }, ac: 13, type: 'humanoid', size: 'small' });

async function fixture(db: Db) {
  const dmId = await seedUser(db, { username: 'dm' });
  const playerId = await seedUser(db, { username: 'player' });
  const strangerId = await seedUser(db, { username: 'stranger' });
  const grantedId = await seedUser(db, { username: 'granted' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [playerId], code: CODE });
  await seedContent(db, [
    { kind: 'monster', slug: 'goblin', name: 'Goblin', data: monster('Goblin') },
    // The DM's own unpublished homebrew: visible to the DM.
    { kind: 'monster', slug: 'dm-draft', ownerUserId: dmId, publishedAt: null, data: monster('Draft') },
    // Another user's private draft: never visible.
    { kind: 'monster', slug: 'secret', ownerUserId: strangerId, publishedAt: null, data: monster('Secret') },
    // Another user's published row: visible only through a campaign grant.
    { kind: 'monster', slug: 'granted-beast', ownerUserId: grantedId, data: monster('Granted') },
    { kind: 'monster', slug: 'ungranted', ownerUserId: strangerId, data: monster('Ungranted') }
  ]);
  await seedContentGrant(db, { campaignId, grantType: 'author', grantKey: grantedId });
  return { dmId, playerId, strangerId, grantedId, campaignId };
}

const get = (userId: string, slug: string, author?: string) =>
  GET(
    makeEvent({
      user: asUser(userId),
      params: { code: CODE, slug },
      searchParams: author ? { author } : undefined
    })
  );

describe('GET /api/campaigns/[code]/monsters/[slug]', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('returns a global monster row to the DM', async () => {
    const { dmId } = await fixture(db);
    const res = await get(dmId, 'goblin');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ kind: 'monster', slug: 'goblin', name: 'Goblin' });
    expect(body.data.hp).toEqual({ max: 7 });
  });

  it("returns the DM's own private draft and a campaign-granted author's monster", async () => {
    const { dmId, grantedId } = await fixture(db);
    expect((await get(dmId, 'dm-draft', dmId)).status).toBe(200);
    expect((await get(dmId, 'granted-beast', grantedId)).status).toBe(200);
  });

  it("404s another user's rows outside the DM's scope", async () => {
    const { dmId, strangerId } = await fixture(db);
    await expectHttpError(get(dmId, 'secret', strangerId), 404);
    await expectHttpError(get(dmId, 'ungranted', strangerId), 404);
    // No author: only the global row of that slug, never someone's homebrew.
    await expectHttpError(get(dmId, 'secret'), 404);
  });

  it('403s a player and a non-member', async () => {
    const { playerId, strangerId } = await fixture(db);
    await expectHttpError(get(playerId, 'goblin'), 403);
    await expectHttpError(get(strangerId, 'goblin'), 403);
  });
});
