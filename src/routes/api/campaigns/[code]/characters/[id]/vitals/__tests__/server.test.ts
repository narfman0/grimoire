import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedMinimumContent,
  minCharDoc,
  seedBarbarianContent,
  barbarianDoc
} from '$lib/server/__tests__/fixtures';
import { buildPartyDashboard } from '$lib/server/party-dashboard';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { POST } from '../+server';
import { POST as SHEET_POST } from '../../../../../../characters/[id]/vitals/+server';
import * as watchRoute from '../../../../../../watch/[token]/+server';

type Db = ReturnType<typeof setupTestDb>;
const CODE = 'PARTYV';
const asUser = (id: string, username = 'u') => ({
  id,
  username,
  isAdmin: false,
  email: null,
  emailVerified: false
});

async function fixture(db: Db) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const ownerId = await seedUser(db, { username: 'owner' });
  const allyId = await seedUser(db, { username: 'ally' });
  const strangerId = await seedUser(db, { username: 'stranger' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [ownerId, allyId], code: CODE });
  const heroId = await seedCharacter(db, {
    campaignId,
    ownerUserId: ownerId,
    linkToCampaign: true,
    document: { ...minCharDoc('hero'), currentHp: 27 }
  });
  return { dmId, ownerId, allyId, strangerId, campaignId, heroId };
}

async function setPerms(db: Db, campaignId: string, perms: Record<string, boolean>) {
  await db
    .update(schema.campaigns)
    .set({ permissionsJson: JSON.stringify(perms) })
    .where(eq(schema.campaigns.id, campaignId));
}

async function hpOf(db: Db, id: string) {
  const [r] = await db
    .select({ document: schema.characters.document })
    .from(schema.characters)
    .where(eq(schema.characters.id, id));
  return JSON.parse(r.document as string).currentHp as number;
}

const post = (userId: string, id: string, ops: unknown[], opId: string = crypto.randomUUID()) =>
  POST(makeEvent({ user: asUser(userId), params: { code: CODE, id }, body: { opId, ops } }));

describe('POST /api/campaigns/[code]/characters/[id]/vitals', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('applies ops for the DM, the owner and (by default) any member', async () => {
    const { dmId, ownerId, allyId, heroId } = await fixture(db);
    for (const who of [dmId, ownerId, allyId]) {
      const res = await post(who, heroId, [{ op: 'damage', amount: 2 }]);
      expect(res.status).toBe(200);
    }
    expect(await hpOf(db, heroId)).toBe(21);
  });

  it('returns the snapshot, undo and summary', async () => {
    const { allyId, heroId } = await fixture(db);
    const res = await post(allyId, heroId, [{ op: 'damage', amount: 7 }, { op: 'addCondition', condition: 'prone' }]);
    const body = await res.json();
    expect(body.vitals.currentHp).toBe(20);
    expect(body.vitals.conditions).toEqual(['prone']);
    expect(body.limits.maxHp).toBe(27);
    expect(body.summary).toBe('−7 HP; +prone');
    expect(body.undo).toEqual([
      { op: 'removeCondition', condition: 'prone' },
      { op: 'adjustHp', delta: 7 }
    ]);
    // Undo as a new request restores the exact prior state.
    await post(allyId, heroId, body.undo);
    expect(await hpOf(db, heroId)).toBe(27);
  });

  it('a member without editOthersVitals is refused; the owner still may', async () => {
    const { ownerId, allyId, campaignId, heroId } = await fixture(db);
    await setPerms(db, campaignId, { editOthersVitals: false });
    await expectHttpError(post(allyId, heroId, [{ op: 'damage', amount: 1 }]), 403);
    expect((await post(ownerId, heroId, [{ op: 'damage', amount: 1 }])).status).toBe(200);
    // Economy is planForOthers' business, still on.
    expect((await post(allyId, heroId, [{ op: 'economy', field: 'action', used: true }])).status).toBe(200);
  });

  it('economy ops are gated by planForOthers', async () => {
    const { dmId, allyId, campaignId, heroId } = await fixture(db);
    await setPerms(db, campaignId, { planForOthers: false });
    await expectHttpError(post(allyId, heroId, [{ op: 'movement', delta: 10 }]), 403);
    await expectHttpError(
      post(allyId, heroId, [{ op: 'damage', amount: 1 }, { op: 'newRound' }]),
      403
    );
    expect(await hpOf(db, heroId)).toBe(27);
    expect((await post(allyId, heroId, [{ op: 'damage', amount: 1 }])).status).toBe(200);
    expect((await post(dmId, heroId, [{ op: 'newRound' }])).status).toBe(200);
  });

  it('refuses non-members and characters not linked to the campaign', async () => {
    const { dmId, strangerId, ownerId, heroId } = await fixture(db);
    await expectHttpError(post(strangerId, heroId, [{ op: 'damage', amount: 1 }]), 403);
    const strayId = await seedCharacter(db, { ownerUserId: ownerId, document: minCharDoc('stray') });
    await expectHttpError(post(dmId, strayId, [{ op: 'damage', amount: 1 }]), 404);
  });

  it('requires a session: spectators (token links) are read-only', async () => {
    const { heroId } = await fixture(db);
    await expectHttpError(
      POST(makeEvent({ user: null, params: { code: CODE, id: heroId }, body: { opId: crypto.randomUUID(), ops: [{ op: 'damage', amount: 1 }] } })),
      401
    );
    // The spectator API exposes reads only.
    expect(Object.keys(watchRoute).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k))).toEqual([]);
  });

  it('CAS mismatch answers 409 with the current values and who changed them', async () => {
    const { dmId, allyId, heroId } = await fixture(db);
    await post(allyId, heroId, [{ op: 'damage', amount: 4 }]);
    const res = await post(dmId, heroId, [{ op: 'setHp', value: 10, expected: 27 }]);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.actual).toBe(23);
    expect(body.vitals.currentHp).toBe(23);
    expect(body.lastChangedBy).toBe('ally');
    const retry = await post(dmId, heroId, [{ op: 'setHp', value: 10, expected: 23 }]);
    expect(retry.status).toBe(200);
    expect(await hpOf(db, heroId)).toBe(10);
  });

  it('a repeated opId applies once', async () => {
    const { allyId, heroId } = await fixture(db);
    const opId = crypto.randomUUID();
    const a = await (await post(allyId, heroId, [{ op: 'damage', amount: 5 }], opId)).json();
    const b = await (await post(allyId, heroId, [{ op: 'damage', amount: 5 }], opId)).json();
    expect(b).toEqual(a);
    expect(await hpOf(db, heroId)).toBe(22);
  });

  it('rejects malformed ops and unknown resources', async () => {
    const { dmId, heroId } = await fixture(db);
    await expectHttpError(post(dmId, heroId, [{ op: 'explode' }]), 400);
    await expectHttpError(post(dmId, heroId, []), 400);
    await expectHttpError(post(dmId, heroId, [{ op: 'spend', key: 'spell-slot/L1' }]), 400);
  });

  it('hit dice spend against the class level', async () => {
    const { ownerId, heroId } = await fixture(db);
    const body = await (await post(ownerId, heroId, [{ op: 'spendHitDie', classSlug: 'fighter', n: 5 }])).json();
    expect(body.vitals.hitDiceSpent).toEqual({ fighter: 3 });
  });
});

describe('activation pools (Ogila, Barbarian 10: Rage 4/long rest)', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  async function ogila() {
    const f = await fixture(db);
    await seedBarbarianContent(db);
    const ogilaId = await seedCharacter(db, {
      campaignId: f.campaignId,
      ownerUserId: f.ownerId,
      linkToCampaign: true,
      document: barbarianDoc('ogila')
    });
    return { ...f, ogilaId };
  }

  async function activationsOf(id: string) {
    const [r] = await db
      .select({ document: schema.characters.document })
      .from(schema.characters)
      .where(eq(schema.characters.id, id));
    return JSON.parse(r.document as string).activations;
  }

  it('the dashboard offers Rage as a spendable pool with limits', async () => {
    const { campaignId, ogilaId } = await ogila();
    const dash = await buildPartyDashboard({ id: campaignId, name: 'x' });
    const m = dash.party.find((p) => p.id === ogilaId)!;
    expect(m.pools).toContainEqual({ key: 'rage', name: 'Rage', max: 4, group: 'activation' });
    expect(m.limits?.activations?.rage).toEqual({ name: 'Rage', usesMax: 4, condition: 'rage', endsAtZeroHp: true });
    expect(m.resources).toContainEqual({ id: 'activation:rage', name: 'Rage', current: 4, max: 4 });
  });

  it('any member can start Rage (spending a use), spend and restore uses, and end it', async () => {
    const { allyId, ogilaId } = await ogila();
    let body = await (await post(allyId, ogilaId, [{ op: 'activate', id: 'rage', on: true, spendUse: true }])).json();
    expect(body.vitals.activations.rage).toEqual({ active: true, usesRemaining: 3 });
    expect(body.summary).toBe('Rage on');
    expect(await activationsOf(ogilaId)).toEqual({ rage: { active: true, usesRemaining: 3 } });

    body = await (await post(allyId, ogilaId, [{ op: 'spendActivation', id: 'rage' }])).json();
    expect(body.vitals.activations.rage.usesRemaining).toBe(2);
    await post(allyId, ogilaId, [{ op: 'restoreActivation', id: 'rage' }]);
    body = await (await post(allyId, ogilaId, [{ op: 'activate', id: 'rage', on: false }])).json();
    expect(await activationsOf(ogilaId)).toEqual({ rage: { active: false, usesRemaining: 3 } });
    // Undo of "end" switches it back on without spending.
    await post(allyId, ogilaId, body.undo);
    expect(await activationsOf(ogilaId)).toEqual({ rage: { active: true, usesRemaining: 3 } });
  });

  it('two people starting Rage at once spend one use', async () => {
    const { dmId, allyId, ogilaId } = await ogila();
    const op = [{ op: 'activate', id: 'rage', on: true, spendUse: true }];
    const res = await Promise.all([post(dmId, ogilaId, op), post(allyId, ogilaId, op)]);
    expect(res.map((r) => r.status)).toEqual([200, 200]);
    expect(await activationsOf(ogilaId)).toEqual({ rage: { active: true, usesRemaining: 3 } });
  });

  it('starting Rage with none left is a 409; unknown activations are a 400', async () => {
    const { allyId, ogilaId } = await ogila();
    await post(allyId, ogilaId, [{ op: 'spendActivation', id: 'rage', n: 4 }]);
    await expectHttpError(post(allyId, ogilaId, [{ op: 'activate', id: 'rage', on: true, spendUse: true }]), 409);
    await expectHttpError(post(allyId, ogilaId, [{ op: 'spendActivation', id: 'bladesong' }]), 400);
  });

  it('activation ops follow editOthersVitals', async () => {
    const { allyId, ownerId, campaignId, ogilaId } = await ogila();
    await setPerms(db, campaignId, { editOthersVitals: false });
    await expectHttpError(post(allyId, ogilaId, [{ op: 'spendActivation', id: 'rage' }]), 403);
    expect((await post(ownerId, ogilaId, [{ op: 'spendActivation', id: 'rage' }])).status).toBe(200);
  });
});

describe('POST /api/characters/[id]/vitals (sheet)', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  const sheet = (userId: string, id: string, ops: unknown[]) =>
    SHEET_POST(makeEvent({ user: asUser(userId), params: { id }, body: { opId: crypto.randomUUID(), ops } }));

  it('owner and DM may; other members may not', async () => {
    const { dmId, ownerId, allyId, heroId } = await fixture(db);
    expect((await sheet(ownerId, heroId, [{ op: 'heal', amount: 1 }, { op: 'damage', amount: 3 }])).status).toBe(200);
    expect((await sheet(dmId, heroId, [{ op: 'damage', amount: 1 }])).status).toBe(200);
    await expectHttpError(sheet(allyId, heroId, [{ op: 'damage', amount: 1 }]), 403);
    expect(await hpOf(db, heroId)).toBe(23);
  });
});
