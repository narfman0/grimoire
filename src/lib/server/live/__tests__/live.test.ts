import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedMinimumContent,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { subscribe, subscriberCount, type LiveEvent } from '../bus';
import { liveStream } from '../sse';
import { applyVitalsOpsToCharacter } from '$lib/server/vitals/apply';
import { rotateSpectatorToken } from '$lib/server/spectator-token';
import { GET as MEMBER_LIVE } from '../../../../routes/api/campaigns/[code]/live/+server';
import { GET as WATCH_LIVE } from '../../../../routes/api/watch/[token]/live/+server';

type Db = ReturnType<typeof setupTestDb>;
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
  const annId = await seedUser(db, { username: 'ann' });
  const strangerId = await seedUser(db, { username: 'stranger' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [annId], code: 'HQWEAB' });
  const { campaignId: otherCampaignId } = await seedCampaign(db, { dmId, code: 'HQWEAC' });
  const heroId = await seedCharacter(db, {
    campaignId,
    ownerUserId: annId,
    linkToCampaign: true,
    document: { ...minCharDoc('hero'), currentHp: 27 }
  });
  return { dmId, annId, strangerId, campaignId, otherCampaignId, heroId };
}

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, needle: string): Promise<string> {
  const dec = new TextDecoder();
  let text = '';
  while (!text.includes(needle)) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value);
  }
  return text;
}

describe('live bus + SSE', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('publishes after commit, to the linked campaign only, with the actor', async () => {
    const { annId, campaignId, otherCampaignId, heroId } = await fixture(db);
    const seen: Array<{ event: LiveEvent; storedHp: number }> = [];
    const other: LiveEvent[] = [];
    const unsubA = subscribe(campaignId, (event) => {
      // Synchronous read inside the listener: the write must already be
      // committed when the event fires.
      const row = db
        .select({ document: schema.characters.document })
        .from(schema.characters)
        .where(eq(schema.characters.id, heroId))
        .get();
      seen.push({ event, storedHp: JSON.parse(row!.document as string).currentHp });
    });
    const unsubB = subscribe(otherCampaignId, (e) => other.push(e));
    const opId = crypto.randomUUID();
    await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 7 }], {
      actorUserId: annId,
      campaignId,
      opId
    });
    unsubA();
    unsubB();
    expect(seen).toHaveLength(1);
    expect(seen[0].storedHp).toBe(20);
    expect(seen[0].event).toMatchObject({
      type: 'vitals',
      characterId: heroId,
      summary: '−7 HP',
      actor: { username: 'ann' },
      opId
    });
    expect(seen[0].event.vitals.currentHp).toBe(20);
    expect(seen[0].event.recentOpIds).toContain(opId);
    expect(other).toEqual([]);
  });

  it('nothing is published for a refused (conflicting) batch', async () => {
    const { annId, campaignId, heroId } = await fixture(db);
    const seen: LiveEvent[] = [];
    const unsub = subscribe(campaignId, (e) => seen.push(e));
    await expect(
      applyVitalsOpsToCharacter(heroId, [{ op: 'setHp', value: 1, expected: 99 }], { actorUserId: annId, campaignId })
    ).rejects.toThrow();
    unsub();
    expect(seen).toEqual([]);
  });

  it('streams events with a retry hint and heartbeats; cleans up on abort', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { annId, campaignId, heroId } = await fixture(db);
      const ac = new AbortController();
      const res = liveStream(campaignId, ac.signal, { heartbeatMs: 1000 });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      expect(await readUntil(reader, ': connected')).toContain('retry: 3000');
      expect(subscriberCount(campaignId)).toBe(1);

      vi.advanceTimersByTime(1000);
      expect(await readUntil(reader, ': ping')).toContain(': ping');

      await applyVitalsOpsToCharacter(heroId, [{ op: 'damage', amount: 2 }], { actorUserId: annId, campaignId });
      const text = await readUntil(reader, '\n\n');
      expect(text).toContain('event: vitals');
      const data = JSON.parse(text.split('data: ')[1].split('\n')[0]);
      expect(data.vitals.currentHp).toBe(25);
      expect(data.campaignIds).toBeUndefined();

      ac.abort();
      expect(subscriberCount(campaignId)).toBe(0);
      expect((await reader.read()).done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancelling the stream from the client side also unsubscribes', async () => {
    const { campaignId } = await fixture(db);
    const res = liveStream(campaignId, new AbortController().signal);
    expect(subscriberCount(campaignId)).toBe(1);
    await res.body!.cancel();
    expect(subscriberCount(campaignId)).toBe(0);
  });

  it('member route requires membership; spectator route requires a valid token', async () => {
    const { annId, strangerId, campaignId } = await fixture(db);
    await expectHttpError(MEMBER_LIVE(makeEvent({ user: asUser(strangerId), params: { code: 'HQWEAB' } })), 403);
    await expectHttpError(MEMBER_LIVE(makeEvent({ user: null, params: { code: 'HQWEAB' } })), 401);
    const res = await MEMBER_LIVE(makeEvent({ user: asUser(annId), params: { code: 'HQWEAB' } }));
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    await res.body!.cancel();

    const token = await rotateSpectatorToken(campaignId);
    const w = await WATCH_LIVE(makeEvent({ params: { token } }));
    expect(w.headers.get('content-type')).toContain('text/event-stream');
    await w.body!.cancel();
    await expectHttpError(WATCH_LIVE(makeEvent({ params: { token: token.replace(/./, (c) => (c === 'a' ? 'b' : 'a')) } })), 404);
    expect(subscriberCount(campaignId)).toBe(0);
  });
});
