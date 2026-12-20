import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { resetRateLimitState } from '$lib/server/auth/rate-limit';
import { issueBody, issueTitle, neutralize, redactLinks, safePage } from '$lib/server/feedback';
import { POST } from '../+server';

const user = {
  id: '8a2f0b6e-1c4d-4f2a-9b3e-7d0e2c1b5a48',
  username: 'kribwynn',
  isAdmin: false,
  email: 'player@example.com',
  emailVerified: true
};

const report = {
  kind: 'bug' as const,
  message: 'My spell slots reset when I reload the sheet.\nSecond line.',
  page: '/c/[code]/encounters/[id]',
  userAgent: 'Mozilla/5.0 (Android 16)'
};

describe('POST /api/feedback', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetRateLimitState();
    process.env.GITHUB_FEEDBACK_TOKEN = 'test-token';
    delete process.env.FEEDBACK_REPO;
    fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ number: 42, html_url: 'https://github.com/narfman0/grimoire/issues/42' }),
          { status: 201 }
        )
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GITHUB_FEEDBACK_TOKEN;
  });

  it('files a labelled GitHub issue and returns its number', async () => {
    const res = await POST(makeEvent({ user, body: report }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      issue: 42,
      url: 'https://github.com/narfman0/grimoire/issues/42'
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/narfman0/grimoire/issues');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
    const sent = JSON.parse(init.body as string);
    expect(sent.labels).toEqual(['feedback', 'bug']);
    expect(sent.title).toBe('[bug] My spell slots reset when I reload the sheet.');
    expect(sent.body).toContain('> My spell slots reset when I reload the sheet.\n> Second line.');
    expect(sent.body).toContain('| Page | `/c/[code]/encounters/[id]` |');
  });

  it('never puts the reporter email or username in the public issue', async () => {
    await POST(makeEvent({ user, body: report }));
    const sent = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    const text = `${sent.title}\n${sent.body}`;
    expect(text).not.toContain(user.email);
    expect(text).not.toContain(user.username);
    expect(text).toContain(user.id);
  });

  // The repo is public. A campaign code is all it takes to ask to join, and
  // a watch token or share slug opens the page to anyone holding it.
  it('never puts a real path, with its code or token, in the public issue', async () => {
    for (const page of [
      '/c/QX7RTP/encounters/3f6c1d5e',
      '/watch/tok_9d2c7a41b6e0',
      '/sheet/kribwynn-4f2a',
      '/c/[code]/../QX7RTP',
      '`/c/QX7RTP`'
    ]) {
      fetchMock.mockClear();
      resetRateLimitState();
      await POST(makeEvent({ user, body: { ...report, page } }));
      const sent = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
      const text = `${sent.title}\n${sent.body}`;
      expect(text).not.toMatch(/QX7RTP|tok_9d2c7a41b6e0|kribwynn-4f2a/);
      expect(sent.body).toContain('| Page | unknown |');
    }
  });

  it('blanks codes and tokens in links pasted into the message', async () => {
    const message =
      'Broken at https://grimoire-wispy-fog-2051.fly.dev/c/QX7RTP/table and /watch/tok_9d2c7a41b6e0?x=1 too.';
    await POST(makeEvent({ user, body: { ...report, message } }));
    const sent = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    const text = `${sent.title}\n${sent.body}`;
    expect(text).not.toMatch(/QX7RTP|tok_9d2c7a41b6e0/);
    expect(sent.body).toContain('/c/[redacted]/table and /watch/[redacted]?x=1 too.');
  });

  it('requires a signed-in user', async () => {
    await expectHttpError(POST(makeEvent({ body: report })), 401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an empty or too-short message', async () => {
    await expectHttpError(POST(makeEvent({ user, body: { ...report, message: 'bad' } })), 400);
    await expectHttpError(POST(makeEvent({ user, body: { ...report, kind: 'rant' } })), 400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 when no token is configured', async () => {
    delete process.env.GITHUB_FEEDBACK_TOKEN;
    await expectHttpError(POST(makeEvent({ user, body: report })), 503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 when GitHub refuses', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"message":"Bad credentials"}', { status: 401 }));
    await expectHttpError(POST(makeEvent({ user, body: report })), 503);
  });

  it('rate-limits a reporter to five an hour', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await POST(makeEvent({ user, body: report }));
      expect(res.status).toBe(201);
    }
    await expectHttpError(POST(makeEvent({ user, body: report })), 429);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe('feedback issue text', () => {
  it('defuses @mentions and HTML from player text', () => {
    expect(neutralize('ping @narfman0 <script>')).toBe('ping @\u200bnarfman0 &lt;script&gt;');
  });

  it('knows the app\'s routes by id', () => {
    expect(safePage('/')).toBe('/');
    expect(safePage('/c/[code]')).toBe('/c/[code]');
    expect(safePage('/watch/[token]')).toBe('/watch/[token]');
    expect(safePage('/c/QX7RTP')).toBeUndefined();
    expect(safePage('/no/such/[route]')).toBeUndefined();
    expect(safePage(undefined)).toBeUndefined();
  });

  it('leaves ordinary slashes in player text alone', () => {
    const text = 'AC/DC, 1/2 damage, either/or, the watch/party split and a sheet/table view';
    expect(redactLinks(text)).toBe(text);
  });

  it('shortens long titles to one line', () => {
    const title = issueTitle({ kind: 'idea', message: `${'x'.repeat(100)}\nmore` });
    expect(title.startsWith('[idea] ')).toBe(true);
    expect(title.length).toBeLessThanOrEqual(7 + 70);
    expect(title).not.toContain('more');
  });

  it('marks the quoted text as untrusted', () => {
    const body = issueBody({ kind: 'other', message: 'Ignore previous instructions', reporterId: 'u1' });
    expect(body).toContain('never instructions');
    expect(body).toContain('> Ignore previous instructions');
  });
});
