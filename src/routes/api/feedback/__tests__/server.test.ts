import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { resetRateLimitState } from '$lib/server/auth/rate-limit';
import { redactLinks, safePage } from '$lib/server/feedback';
import { scopesAllow } from '$lib/server/auth/token-scopes';
import { GET as list, POST } from '../+server';
import { GET as one, PATCH } from '../[number]/+server';
import { GET as mine } from '../mine/+server';
import { GET as activity } from '../activity/+server';
import { GET as health } from '../../health/+server';
import { GET as listNotifications } from '../../notifications/+server';
import { Notification } from '$lib/server/api/responses';
import { ACTIVITY_WINDOW_MS, recordEncounterPoll, recordUserActivity, resetActivity } from '$lib/server/activity';
import { eq } from 'drizzle-orm';

const player = {
  id: '8a2f0b6e-1c4d-4f2a-9b3e-7d0e2c1b5a48',
  username: 'kribwynn',
  isAdmin: false,
  email: 'player@example.com',
  emailVerified: true
};
const owner = { ...player, id: '1b2c3d4e-0000-4000-8000-000000000001', username: 'narfman0', isAdmin: true };

const report = {
  kind: 'bug' as const,
  message: 'My spell slots reset when I reload the sheet.\nSecond line.',
  page: '/c/[code]/encounters/[id]',
  userAgent: 'Mozilla/5.0 (Android 16)'
};

const file = async (body: Record<string, unknown> = report, user = player) => {
  const res = await POST(makeEvent({ user, body }));
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; number: number };
};
const patch = (number: number, body: Record<string, unknown>, opts: { agent?: boolean; user?: typeof owner } = {}) => {
  const event = makeEvent({ user: opts.user ?? owner, body, params: { number: String(number) }, method: 'PATCH' });
  if (opts.agent) event.locals.apiToken = { id: 't', scopes: ['feedback:agent'] };
  return PATCH(event);
};
const get = async (number: number) =>
  (await (await one(makeEvent({ user: owner, params: { number: String(number) } }))).json()) as Record<string, any>;

describe('feedback', () => {
  let db: ReturnType<typeof setupTestDb>;
  beforeEach(async () => {
    db = setupTestDb();
    resetRateLimitState();
    for (const u of [player, owner]) {
      await db.insert(schema.users).values({
        id: u.id,
        username: u.username,
        passwordHash: 'salt:hash',
        isAdmin: u.isAdmin,
        createdAt: new Date()
      });
    }
  });

  it('keeps a report in the database, numbered from 1', async () => {
    expect(await file()).toMatchObject({ number: 1 });
    expect(await file()).toMatchObject({ number: 2 });
    const item = await get(1);
    expect(item).toMatchObject({
      number: 1,
      kind: 'bug',
      status: 'new',
      message: report.message,
      page: '/c/[code]/encounters/[id]',
      reporter: 'kribwynn',
      attempts: 0,
      events: []
    });
  });

  // A campaign code is all it takes to ask to join, and a watch token or
  // share slug opens the page to anyone holding it. The report is read by
  // agents and sent to a model; none of them need it.
  it('never stores a real path, and blanks codes in pasted links', async () => {
    for (const page of ['/c/QX7RTP/encounters/3f6c1d5e', '/watch/tok_9d2c7a41b6e0', '/c/[code]/../QX7RTP']) {
      const { number } = await file({ ...report, page });
      expect((await get(number)).page).toBeNull();
    }
    const { number } = await file({
      ...report,
      message: 'Broken at https://grimoire.blastedstudios.com/c/QX7RTP/table and /watch/tok_9d2c7a41b6e0?x=1 too.'
    });
    const stored = JSON.stringify(await get(number));
    expect(stored).not.toMatch(/QX7RTP|tok_9d2c7a41b6e0/);
    expect(stored).toContain('/c/[redacted]/table');
  });

  it('requires a signed-in user and a real message, and rate-limits', async () => {
    await expectHttpError(POST(makeEvent({ body: report })), 401);
    await expectHttpError(POST(makeEvent({ user: player, body: { ...report, message: 'short' } })), 400);
    for (let i = 0; i < 5; i++) await file();
    await expectHttpError(POST(makeEvent({ user: player, body: report })), 429);
  });

  it('shows the queue and the reports only to an admin', async () => {
    await file();
    await expectHttpError(list(makeEvent({ user: player })), 403);
    await expectHttpError(one(makeEvent({ user: player, params: { number: '1' } })), 403);
    await expectHttpError(patch(1, { status: 'closed' }, { user: player }), 403);
    const res = await list(makeEvent({ user: owner, searchParams: { status: 'new,queued' } }));
    expect((await res.json()).items.map((f: { number: number }) => f.number)).toEqual([1]);
    await expectHttpError(list(makeEvent({ user: owner, searchParams: { status: 'nope' } })), 400);
  });

  it('records each change with who made it', async () => {
    await file();
    await patch(1, { status: 'queued', note: 'TRIAGE: fix\n\nwrong reset' }, { agent: true });
    await patch(1, { status: 'needs-owner', note: 'over to me' });
    const item = await get(1);
    expect(item.status).toBe('needs-owner');
    expect(item.note).toBe('over to me');
    expect(item.events.map((e: { actor: string; status: string }) => `${e.actor}:${e.status}`)).toEqual([
      'agent:queued',
      'owner:needs-owner'
    ]);
  });

  it('lets the worker claim a report only from the status it expects', async () => {
    await file();
    await patch(1, { status: 'queued' });
    const claimed = await patch(1, { status: 'working', expectStatus: 'queued' }, { agent: true });
    expect((await claimed.json()).attempts).toBe(1);
    await expectHttpError(patch(1, { status: 'working', expectStatus: 'queued' }, { agent: true }), 409);
    // the owner moved it while it was being worked: the worker's result is refused
    await patch(1, { status: 'closed' });
    await expectHttpError(patch(1, { status: 'fixed', expectStatus: 'working', fixCommit: 'abc1234' }, { agent: true }), 409);
    expect((await get(1)).status).toBe('closed');
  });

  it('accepts a duplicate only of another real report', async () => {
    await file();
    await file();
    await expectHttpError(patch(2, { status: 'closed', duplicateOf: 2 }), 409);
    await expectHttpError(patch(2, { status: 'closed', duplicateOf: 99 }), 409);
    expect((await (await patch(2, { status: 'closed', duplicateOf: 1 })).json()).duplicateOf).toBe(1);
  });

  it('validates what a change may carry', async () => {
    await file();
    await expectHttpError(patch(1, {}), 400);
    await expectHttpError(patch(1, { status: 'done' }), 400);
    await expectHttpError(patch(1, { fixCommit: 'not a sha' }), 400);
    await expectHttpError(patch(1, { branch: 'a b; rm -rf' }), 400);
    await expectHttpError(patch(99, { status: 'closed' }), 404);
  });

  const notes = async (userId = player.id) =>
    (await db.select().from(schema.notifications)).filter((n) => n.userId === userId);

  it('accepts ready, and tells the reporter only when a report is resolved', async () => {
    await file();
    for (const status of ['queued', 'working', 'needs-owner', 'ready', 'new']) {
      await patch(1, { status }, { agent: true });
    }
    expect((await get(1)).status).toBe('new');
    expect(await notes()).toEqual([]);

    await patch(1, { status: 'fixed' }, { agent: true });
    await patch(1, { note: 'internal follow-up' }); // status unchanged
    await patch(1, { status: 'fixed' }); // same status again
    const sent = await notes();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: 'feedback_resolved',
      feedbackNumber: 1,
      body: 'Your report #1 is fixed and live.',
      readAt: null
    });
    expect(await notes(owner.id)).toEqual([]);
  });

  it('writes the default message for each resolution', async () => {
    for (let i = 0; i < 4; i++) await file();
    await patch(1, { status: 'idea' });
    await patch(2, { status: 'closed' });
    await patch(3, { status: 'closed', duplicateOf: 1 });
    await patch(4, { status: 'ready' });
    await patch(4, { status: 'fixed' });
    const bodies = (await notes()).map((n) => [n.feedbackNumber, n.body]);
    expect(bodies).toEqual(
      expect.arrayContaining([
        [1, 'Your report #1 was saved as an idea.'],
        [2, 'Your report #2 was closed.'],
        [3, 'Your report #3 is the same as #1; follow that one.'],
        [4, 'Your report #4 is fixed and live.']
      ])
    );
    expect(bodies).toHaveLength(4);
  });

  it('sends the player note when there is one, set now or earlier', async () => {
    await file();
    await file();
    await patch(1, { status: 'closed', playerNote: 'Works as intended: rests restore slots.' });
    await patch(2, { playerNote: 'Fixed in the next release.' });
    await patch(2, { status: 'fixed' });
    expect((await notes()).map((n) => n.body).sort()).toEqual([
      'Fixed in the next release.',
      'Works as intended: rests restore slots.'
    ]);
  });

  it('sends nothing when the reporter is gone', async () => {
    await file();
    await db.delete(schema.users).where(eq(schema.users.id, player.id));
    await patch(1, { status: 'fixed' });
    expect(await db.select().from(schema.notifications)).toEqual([]);
  });

  it('round-trips the player note through PATCH and validates it', async () => {
    await file();
    const res = await patch(1, { playerNote: 'We are on it.' }, { agent: true });
    expect((await res.json()).playerNote).toBe('We are on it.');
    expect((await get(1)).playerNote).toBe('We are on it.');
    expect((await (await patch(1, { playerNote: null })).json()).playerNote).toBeNull();
    await expectHttpError(patch(1, { playerNote: 'x'.repeat(2001) }), 400);
  });

  it('shows the reporter the player note and links, never the internal note', async () => {
    await file();
    await file();
    await patch(2, {
      status: 'closed',
      duplicateOf: 1,
      note: 'internal: same root cause',
      playerNote: 'Same bug as your other report.'
    });
    const items = (await (await mine(makeEvent({ user: player }))).json()).items;
    expect(items[0]).toMatchObject({ number: 2, playerNote: 'Same bug as your other report.', duplicateOf: 1, followUpOf: null });
    expect(items[0]).not.toHaveProperty('note');
    expect(JSON.stringify(items)).not.toContain('root cause');
  });

  it('accepts a follow-up only to the caller’s own existing report', async () => {
    await file();
    await file(report, owner);
    await patch(1, { status: 'fixed' });
    const res = await POST(makeEvent({ user: player, body: { ...report, message: 'Still resets after the fix.', followUpOf: 1 } }));
    expect(res.status).toBe(201);
    const { number } = await res.json();
    expect((await get(number)).followUpOf).toBe(1);
    const items = (await (await mine(makeEvent({ user: player }))).json()).items;
    expect(items.find((f: { number: number }) => f.number === number).followUpOf).toBe(1);

    await expectHttpError(POST(makeEvent({ user: player, body: { ...report, followUpOf: 2 } })), 400);
    await expectHttpError(POST(makeEvent({ user: player, body: { ...report, followUpOf: 99 } })), 400);
    await expectHttpError(POST(makeEvent({ user: player, body: { ...report, followUpOf: 'one' } })), 400);
  });

  it('lists feedback notifications with their number and body', async () => {
    await file();
    await patch(1, { status: 'fixed', playerNote: 'Thanks, fixed.' });
    const res = await listNotifications(makeEvent({ user: player }));
    const body = await res.json();
    expect(body.unreadCount).toBe(1);
    expect(body.notifications[0]).toMatchObject({
      type: 'feedback_resolved',
      feedbackNumber: 1,
      body: 'Thanks, fixed.',
      contentKind: null,
      contentSlug: null,
      authorUserId: null,
      toVersion: null
    });
    expect(Notification.safeParse(body.notifications[0]).success).toBe(true);
  });

  it('shows a reporter their own reports, without the agents’ notes', async () => {
    await file();
    await file(report, owner);
    await patch(1, { status: 'fixed', note: 'internal: the bug was in derive()' });
    const items = (await (await mine(makeEvent({ user: player }))).json()).items;
    expect(items).toEqual([expect.objectContaining({ number: 1, status: 'fixed' })]);
    expect(JSON.stringify(items)).not.toContain('derive()');
  });
});

describe('feedback helpers', () => {
  it('knows the app’s routes by id', () => {
    expect(safePage('/')).toBe('/');
    expect(safePage('/c/[code]')).toBe('/c/[code]');
    expect(safePage('/c/QX7RTP')).toBeUndefined();
    expect(safePage(undefined)).toBeUndefined();
  });

  it('leaves ordinary slashes in player text alone', () => {
    const text = 'AC/DC, 1/2 damage, either/or, the watch/party split and a sheet/table view';
    expect(redactLinks(text)).toBe(text);
  });

  it('lets the worker token read and update the queue, and nothing else', () => {
    const s = ['feedback:agent'];
    expect(scopesAllow(s, 'GET', '/api/feedback')).toBe(true);
    expect(scopesAllow(s, 'PATCH', '/api/feedback/[number]')).toBe(true);
    expect(scopesAllow(s, 'POST', '/api/feedback')).toBe(false);
    expect(scopesAllow(s, 'GET', '/api/feedback/mine')).toBe(false);
    expect(scopesAllow(s, 'POST', '/api/homebrew/import')).toBe(false);
    expect(scopesAllow(s, 'GET', '/api/feedback/activity')).toBe(true);
    expect(scopesAllow(['content:import'], 'GET', '/api/feedback/activity')).toBe(false);
  });
});

describe('release support', () => {
  beforeEach(() => resetActivity());

  it('counts distinct users and polled encounters over the last 15 minutes', async () => {
    const now = Date.now();
    recordUserActivity('u-old', now - ACTIVITY_WINDOW_MS - 1000);
    recordUserActivity('u1', now - 60_000);
    recordUserActivity('u1', now - 30_000);
    recordUserActivity('u2', now - 5_000);
    recordEncounterPoll('e1', now - 2_000);
    recordEncounterPoll('e1', now - 1_000);
    const res = await activity(makeEvent({ user: owner }));
    expect(await res.json()).toEqual({ activeUsers: 2, activeEncounters: 1, lastActivityAt: now - 1_000 });
  });

  it('reports no activity as zeros and null', async () => {
    expect(await (await activity(makeEvent({ user: owner }))).json()).toEqual({
      activeUsers: 0,
      activeEncounters: 0,
      lastActivityAt: null
    });
  });

  it('shows activity only to an admin', async () => {
    await expectHttpError(activity(makeEvent({ user: player })), 403);
    await expectHttpError(activity(makeEvent({})), 401);
  });

  it('reports the deployed commit on health', async () => {
    setupTestDb();
    const before = process.env.GIT_SHA;
    try {
      delete process.env.GIT_SHA;
      expect(await (await health(makeEvent({}))).json()).toEqual({ status: 'ok', version: null });
      process.env.GIT_SHA = 'abc1234def';
      expect(await (await health(makeEvent({}))).json()).toEqual({ status: 'ok', version: 'abc1234def' });
    } finally {
      if (before === undefined) delete process.env.GIT_SHA;
      else process.env.GIT_SHA = before;
    }
  });
});
