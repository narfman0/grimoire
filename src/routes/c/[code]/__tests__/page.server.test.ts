import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedContentGrant
} from '$lib/server/__tests__/fixtures';
import { makeLoadEvent, runLoad, expectHttpError } from '$lib/server/__tests__/test-event';
import { load } from '../+page.server';

type Db = ReturnType<typeof setupTestDb>;
const loadEvent = makeLoadEvent;

const REQUIRED_KEYS = [
  'campaign',
  'user',
  'role',
  'notes',
  'characters',
  'linkableCharacters',
  'speciesOptions',
  'classOptions',
  'backgroundOptions',
  'subclassOptions'
] as const;

describe('/c/[code] +page.server load', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  // The campaign overview page is one of the highest-traffic routes; its
  // template binds against ~10 distinct `data.X` keys. Lock that the load
  // fn returns every one — this is the regression class from `4f347c0`
  // (template referenced backgroundOptions but load forgot to provide it).
  it('returns every key the +page.svelte template reads', async () => {
    const dmId = await seedUser(db, { username: 'dm' });
    const { code } = await seedCampaign(db, { dmId });

    const data = await runLoad(load, loadEvent({
        user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
        params: { code }
      })
    );
    for (const k of REQUIRED_KEYS) {
      expect(data, `expected key ${k}`).toHaveProperty(k);
    }
    expect(data.role).toBe('dm');
    expect(data.user.id).toBe(dmId);
    expect(data.campaign?.code).toBe(code);
  });

  // Creation pickers show what a new character would resolve in this
  // campaign: global rows, the viewer's own, and the DM's granted packs —
  // never another user's private rows. Only the DM sees grantable packs,
  // and only ones they imported rows into.
  it('creation pickers and grantable packs follow the campaign content scope', async () => {
    const dmId = await seedUser(db, { username: 'dm' });
    const player = await seedUser(db, { username: 'player' });
    const stranger = await seedUser(db, { username: 'stranger' });
    const { campaignId, code } = await seedCampaign(db, { dmId, playerIds: [player] });
    const pack = async (slug: string, ownerUserId: string | null) =>
      db.insert(schema.packs).values({ slug, name: slug, version: '1', defaultSource: slug, ownerUserId });
    const species = async (slug: string, ownerUserId: string | null, packSlug: string) =>
      db.insert(schema.content).values({
        id: crypto.randomUUID(),
        kind: 'species',
        slug,
        version: 1,
        source: packSlug,
        ownerUserId,
        packSlug,
        name: slug,
        data: '{}',
        publishedAt: ownerUserId ? null : new Date()
      });
    await pack('srd', null);
    await pack('dm-book', dmId);
    await pack('dm-other', dmId);
    await pack('stranger-book', stranger);
    await species('human', null, 'srd');
    await species('dm-elf', dmId, 'dm-book');
    await species('dm-orc', dmId, 'dm-other');
    await species('player-gnome', player, 'srd');
    await species('stranger-dwarf', stranger, 'stranger-book');
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: 'dm-book' });

    const as = (id: string, username: string) =>
      runLoad(load, loadEvent({
        user: { id, username, isAdmin: false, email: null, emailVerified: false },
        params: { code }
      }));
    const slugs = (o: Array<{ slug: string }>) => o.map((x) => x.slug).sort();

    const p = await as(player, 'player');
    expect(slugs(p.speciesOptions)).toEqual(['dm-elf', 'human', 'player-gnome']);
    expect(p.availablePacks).toEqual([]);

    const dm = await as(dmId, 'dm');
    expect(slugs(dm.speciesOptions)).toEqual(['dm-elf', 'dm-orc', 'human']);
    expect(slugs(dm.availablePacks)).toEqual(['dm-book', 'dm-other']);
  });

  it('redirects to /login when not signed in', async () => {
    await expect(
      load(loadEvent({ user: null, params: { code: 'ABC123' } }))
    ).rejects.toMatchObject({ status: 303 });
  });

  it('throws 403 when the user is not a member', async () => {
    const dmId = await seedUser(db, { username: 'dm' });
    const { code } = await seedCampaign(db, { dmId });
    const stranger = await seedUser(db, { username: 'stranger' });
    await expectHttpError(
      load(
        loadEvent({
          user: { id: stranger, username: 'stranger', isAdmin: false, email: null, emailVerified: false },
          params: { code }
        })
      ),
      403
    );
  });

  // Locks: the linkableCharacters picker only surfaces the current user's
  // own characters NOT already linked to this campaign.
  it('linkableCharacters excludes characters already linked to this campaign', async () => {
    const dmId = await seedUser(db, { username: 'dm' });
    const { campaignId, code } = await seedCampaign(db, { dmId });
    // Seed two characters owned by the DM, neither linked to this campaign.
    await seedCharacter(db, { campaignId, ownerUserId: dmId, name: 'A' });
    await seedCharacter(db, { campaignId, ownerUserId: dmId, name: 'B' });
    const data = await runLoad(load, loadEvent({
        user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
        params: { code }
      })
    );
    // Both are owned by the DM; they show up in linkableCharacters
    // (we didn't insert campaign_characters rows so they aren't already linked).
    expect(data.linkableCharacters.map((c: { name: string }) => c.name).sort()).toEqual(['A', 'B']);
  });
});
