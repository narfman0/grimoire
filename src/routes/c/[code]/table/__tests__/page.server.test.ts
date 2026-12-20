import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedEncounter,
  seedParticipant,
  seedMinimumContent,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import { makeLoadEvent, runLoad, expectHttpError } from '$lib/server/__tests__/test-event';
import { load } from '../+page.server';

type Db = ReturnType<typeof setupTestDb>;
const asUser = (id: string) => ({ id, username: 'u', isAdmin: false, email: null, emailVerified: false });

describe('/c/[code]/table load', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('gives the DM the player lens — hidden creatures never reach the table', async () => {
    await seedMinimumContent(db);
    const dmId = await seedUser(db, { username: 'dm' });
    const { campaignId } = await seedCampaign(db, { dmId, code: 'TABLEP' });
    const encounterId = await seedEncounter(db, { campaignId, status: 'live' });
    await seedParticipant(db, { encounterId, kind: 'monster', name: 'Lurker', reveals: { hidden: true } });
    await seedParticipant(db, { encounterId, kind: 'monster', name: 'Ogre' });

    const data = await runLoad(load, makeLoadEvent({ user: asUser(dmId), params: { code: 'tablep' } }));
    expect(data.role).toBe('dm');
    expect(data.dashboard.encounter.combatants.map((c: { name: string }) => c.name)).toEqual(['Enemy 1']);
    expect(JSON.stringify(data)).not.toContain('Lurker');
  });

  it('gives every member write access by default, narrowed by campaign permissions', async () => {
    await seedMinimumContent(db);
    const dmId = await seedUser(db, { username: 'dm' });
    const annId = await seedUser(db, { username: 'ann' });
    const bobId = await seedUser(db, { username: 'bob' });
    const { campaignId } = await seedCampaign(db, { dmId, playerIds: [annId, bobId], code: 'TABLEP' });
    const annsId = await seedCharacter(db, { campaignId, ownerUserId: annId, linkToCampaign: true, document: minCharDoc('a') });
    const bobsId = await seedCharacter(db, { campaignId, ownerUserId: bobId, linkToCampaign: true, document: minCharDoc('b') });

    let data = await runLoad(load, makeLoadEvent({ user: asUser(annId), params: { code: 'TABLEP' } }));
    expect(data.access[bobsId]).toEqual({ vitals: true, economy: true });
    const member = data.dashboard.party.find((m: { id: string }) => m.id === bobsId);
    expect(member.vitals.currentHp).toBe(24);
    expect(member.limits.maxHp).toBe(27);
    expect(member.hitDice).toEqual([{ classSlug: 'fighter', name: 'Fighter', die: 10, total: 3 }]);

    await db
      .update(schema.campaigns)
      .set({ permissionsJson: JSON.stringify({ editOthersVitals: false, planForOthers: false }) })
      .where(eq(schema.campaigns.id, campaignId));
    data = await runLoad(load, makeLoadEvent({ user: asUser(annId), params: { code: 'TABLEP' } }));
    expect(data.access[bobsId]).toEqual({ vitals: false, economy: false });
    // The dashboard carries the switches so an open table view follows them live.
    expect(data.dashboard.permissions).toEqual({ actForOthers: true, editOthersVitals: false, planForOthers: false });
    expect(data.ownIds).toEqual([annsId]);
    expect(data.access[annsId]).toEqual({ vitals: true, economy: true });
    data = await runLoad(load, makeLoadEvent({ user: asUser(dmId), params: { code: 'TABLEP' } }));
    expect(data.access[bobsId]).toEqual({ vitals: true, economy: true });
  });

  it('rejects non-members', async () => {
    const dmId = await seedUser(db, { username: 'dm' });
    await seedCampaign(db, { dmId, code: 'TABLEP' });
    const strangerId = await seedUser(db, { username: 'x' });
    await expectHttpError(load(makeLoadEvent({ user: asUser(strangerId), params: { code: 'TABLEP' } })), 403);
  });
});
