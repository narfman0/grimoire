import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { resetRateLimitState } from '$lib/server/auth/rate-limit';
import { redactLinks, safePage } from '$lib/server/feedback';
import { scopesAllow } from '$lib/server/auth/token-scopes';
import { GET as list, POST } from '../+server';
import { GET as one, PATCH } from '../[number]/+server';
import { GET as mine } from '../mine/+server';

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
  });
});
