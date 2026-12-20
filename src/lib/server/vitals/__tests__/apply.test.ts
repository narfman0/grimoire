import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedMinimumContent,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import { makeEvent } from '$lib/server/__tests__/test-event';
import { applyVitalsOpsToCharacter, VitalsCasConflict } from '../apply';
import { PATCH } from '../../../../routes/api/characters/[id]/+server';

type Db = ReturnType<typeof setupTestDb>;
const asUser = (id: string, username = 'u') => ({
  id,
  username,
  isAdmin: false,
  email: null,
  emailVerified: false
});

async function fixture(db: Db, doc: Record<string, unknown> = {}) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const playerId = await seedUser(db, { username: 'ann' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [playerId], code: 'CORE01' });
  const heroId = await seedCharacter(db, {
    campaignId,
    ownerUserId: playerId,
    linkToCampaign: true,
    document: { ...minCharDoc('hero'), currentHp: 27, ...doc }
  });
  return { dmId, playerId, campaignId, heroId };
}

async function row(db: Db, id: string) {
  const [r] = await db
    .select({ document: schema.characters.document, updatedAt: schema.characters.updatedAt })
    .from(schema.characters)
    .where(eq(schema.characters.id, id));
  return { doc: JSON.parse(r.document as string), updatedAt: r.updatedAt.getTime() };
}

describe('applyVitalsOpsToCharacter', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('N concurrent damage requests total exactly', async () => {
    const { dmId, campaignId, heroId } = await fixture(db);
    const amounts = [1, 2, 3, 4, 5, 1, 2];
    await Promise.all(
      amounts.map((amount) =>
        applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount }], { actorUserId: dmId, campaignId })
      )
    );
    expect((await row(db, heroId)).doc.currentHp).toBe(27 - amounts.reduce((a, b) => a + b, 0));
  });

  it('bumps updatedAt monotonically and leaves it alone on a no-op', async () => {
    const { dmId, campaignId, heroId } = await fixture(db);
    const before = (await row(db, heroId)).updatedAt;
    const a = await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 1 }], { actorUserId: dmId, campaignId });
    const b = await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 1 }], { actorUserId: dmId, campaignId });
    expect(a.updatedAt).toBeGreaterThan(before);
    expect(b.updatedAt).toBeGreaterThan(a.updatedAt);
    expect(b.previousUpdatedAt).toBe(a.updatedAt);
    const noop = await applyVitalsOpsToCharacter(heroId, [{ op: 'restore', key: 'spell-slot/L9' }], {
      actorUserId: dmId,
      campaignId
    });
    expect(noop.updatedAt).toBe(b.updatedAt);
  });

  it('a repeated opId applies once and returns the first result', async () => {
    const { dmId, campaignId, heroId } = await fixture(db);
    const opId = crypto.randomUUID();
    const opts = { actorUserId: dmId, campaignId, opId };
    const [a, b] = await Promise.all([
      applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 5 }], opts),
      applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 5 }], opts)
    ]);
    const c = await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 5 }], opts);
    expect(a).toEqual(b);
    expect(c).toEqual(a);
    expect((await row(db, heroId)).doc.currentHp).toBe(22);
    expect(a.recentOpIds).toContain(opId);
  });

  it('a CAS mismatch throws with the current values and who changed them', async () => {
    const { dmId, playerId, campaignId, heroId } = await fixture(db);
    await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 4 }], { actorUserId: playerId, campaignId });
    try {
      await applyVitalsOpsToCharacter(heroId, [{ op: 'setHp', value: 10, expected: 27 }], {
        actorUserId: dmId,
        campaignId
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(VitalsCasConflict);
      const c = e as VitalsCasConflict;
      expect(c.actual).toBe(23);
      expect(c.vitals.currentHp).toBe(23);
      expect(c.lastChangedBy).toBe('ann');
    }
    expect((await row(db, heroId)).doc.currentHp).toBe(23);
  });

  it('records the change on the session log with the actor', async () => {
    const { playerId, campaignId, heroId } = await fixture(db);
    await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 3 }], { actorUserId: playerId, campaignId });
    const logs = await db.select().from(schema.sessionLog).where(eq(schema.sessionLog.characterId, heroId));
    expect(logs).toHaveLength(1);
    expect(logs[0].kind).toBe('hp');
    expect(logs[0].actorUserId).toBe(playerId);
  });

  it('a sheet PATCH racing a vitals op never loses the op', async () => {
    const { playerId, campaignId, heroId } = await fixture(db);
    for (let i = 0; i < 5; i++) {
      const start = await row(db, heroId);
      const edited = { ...start.doc, details: { backstory: `edit ${i}` } };
      const [res] = await Promise.all([
        PATCH(
          makeEvent({
            user: asUser(playerId),
            method: 'PATCH',
            params: { id: heroId },
            body: { document: edited, baseUpdatedAt: start.updatedAt }
          })
        ),
        applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 1 }], { actorUserId: playerId, campaignId })
      ]);
      const after = await row(db, heroId);
      // The op always lands. The PATCH either went first (200) or saw the
      // op's newer token and got a 409 to rebase on.
      expect(after.doc.currentHp).toBe(start.doc.currentHp - 1);
      expect([200, 409]).toContain(res.status);
      if (res.status === 409) {
        const body = await res.json();
        expect(body.document.currentHp).toBe(start.doc.currentHp - 1);
      } else {
        expect(after.doc.details.backstory).toBe(`edit ${i}`);
      }
    }
  });

  it('a stale-token PATCH after a vitals op gets 409', async () => {
    const { playerId, campaignId, heroId } = await fixture(db);
    const start = await row(db, heroId);
    await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 2 }], { actorUserId: playerId, campaignId });
    const res = await PATCH(
      makeEvent({
        user: asUser(playerId),
        method: 'PATCH',
        params: { id: heroId },
        body: { document: start.doc, baseUpdatedAt: start.updatedAt }
      })
    );
    expect(res.status).toBe(409);
    expect((await row(db, heroId)).doc.currentHp).toBe(25);
  });
});
