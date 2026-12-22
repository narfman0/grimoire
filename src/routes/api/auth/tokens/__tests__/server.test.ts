import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { resetRateLimitState } from '$lib/server/auth/rate-limit';
import { createApiToken, listApiTokens, loadUserFromToken } from '$lib/server/auth/api-tokens';
import { GET, POST } from '../+server';
import { DELETE } from '../[id]/+server';
import { POST as resetPassword } from '../../reset-password/+server';

function userRow(username: string) {
  return {
    id: crypto.randomUUID(),
    username,
    isAdmin: false,
    email: `${username}@example.com`,
    emailVerified: true
  };
}

describe('/api/auth/tokens', () => {
  let db: ReturnType<typeof setupTestDb>;
  const alice = userRow('alice');
  const bob = userRow('bob');

  beforeEach(async () => {
    db = setupTestDb();
    resetRateLimitState();
    for (const u of [alice, bob]) {
      await db.insert(schema.users).values({ id: u.id, username: u.username, passwordHash: 'salt:hash', createdAt: new Date() });
    }
  });

  const create = (user = alice, body: Record<string, unknown> = {}) =>
    POST(makeEvent({ user, body: { name: 'publisher', scopes: ['content:import'], ...body } }));

  it('makes a token, shows it once, and it works', async () => {
    const res = await create(alice, { expiresInDays: 30 });
    expect(res.status).toBe(201);
    const made = await res.json();
    expect(made.token).toMatch(/^grm_/);
    expect(made.expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect((await loadUserFromToken(made.token))?.user.id).toBe(alice.id);

    const list = await (await GET(makeEvent({ user: alice }))).json();
    expect(list.tokens).toHaveLength(1);
    expect(list.tokens[0]).toMatchObject({ id: made.id, name: 'publisher', scopes: ['content:import'] });
    const listed = JSON.stringify(list);
    expect(listed).not.toContain(made.token);
    expect(listed).not.toContain('tokenHash');

    const [log] = await db.select().from(schema.authLog);
    expect(log).toMatchObject({ userId: alice.id, action: 'api_token_created' });
    expect(JSON.stringify(log)).not.toContain(made.token);
  });

  it('rejects a nameless token, an unknown scope and no scopes', async () => {
    await expectHttpError(create(alice, { name: '  ' }), 400);
    await expectHttpError(create(alice, { scopes: ['admin'] }), 400);
    await expectHttpError(create(alice, { scopes: [] }), 400);
    await expectHttpError(create(alice, { expiresInDays: 0 }), 400);
  });

  it('offers admin-only scopes only to admins', async () => {
    await expectHttpError(create(alice, { scopes: ['feedback:agent'] }), 403);
    const admin = { ...alice, isAdmin: true };
    expect((await create(admin, { scopes: ['feedback:agent'] })).status).toBe(201);
  });

  it('mints characters:sync for an admin only', async () => {
    await expectHttpError(create(alice, { scopes: ['characters:sync'] }), 403);
    await expectHttpError(create(alice, { scopes: ['content:import', 'characters:sync'] }), 403);
    const admin = { ...alice, isAdmin: true };
    const res = await create(admin, { name: 'ddb sync', scopes: ['characters:sync'] });
    expect(res.status).toBe(201);
    expect((await res.json()).scopes).toEqual(['characters:sync']);
  });

  it('needs a signed-in person', async () => {
    await expectHttpError(GET(makeEvent({})), 401);
    await expectHttpError(create(null as never), 401);
    await expectHttpError(DELETE(makeEvent({ params: { id: crypto.randomUUID() }, method: 'DELETE' })), 401);
  });

  // hooks never lets a token reach these routes; this is the second lock.
  it('refuses a request that was made with a token', async () => {
    const withToken = (opts: Parameters<typeof makeEvent>[0]) => {
      const event = makeEvent({ user: alice, ...opts });
      event.locals.apiToken = { id: 'x', scopes: ['content:import'] };
      return event;
    };
    await expectHttpError(GET(withToken({})), 403);
    await expectHttpError(POST(withToken({ body: { name: 'more', scopes: ['content:import'] } })), 403);
    await expectHttpError(DELETE(withToken({ params: { id: crypto.randomUUID() }, method: 'DELETE' })), 403);
    expect(await listApiTokens(alice.id)).toHaveLength(0);
  });

  it('revokes your own token and not someone else’s', async () => {
    const made = await (await create()).json();
    await expectHttpError(DELETE(makeEvent({ user: bob, params: { id: made.id }, method: 'DELETE' })), 404);
    expect(await loadUserFromToken(made.token)).not.toBeNull();

    const res = await DELETE(makeEvent({ user: alice, params: { id: made.id }, method: 'DELETE' }));
    expect(res.status).toBe(204);
    expect(await loadUserFromToken(made.token)).toBeNull();
    await expectHttpError(DELETE(makeEvent({ user: alice, params: { id: made.id }, method: 'DELETE' })), 404);
  });

  it('limits how fast tokens are made', async () => {
    for (let i = 0; i < 10; i++) expect((await create()).status).toBe(201);
    await expectHttpError(create(), 429);
  });

  it('a password reset revokes every token of the account', async () => {
    const mine = await createApiToken({ userId: alice.id, name: 'a', scopes: ['content:import'], expiresAt: null });
    const theirs = await createApiToken({ userId: bob.id, name: 'b', scopes: ['content:import'], expiresAt: null });
    await db
      .update(schema.users)
      .set({ passwordResetToken: 'reset-me', passwordResetTokenExpiresAt: new Date(Date.now() + 60_000) });
    const res = await resetPassword(makeEvent({ body: { token: 'reset-me', password: 'a new password' } }));
    expect(res.status).toBe(200);
    const revoked = [await loadUserFromToken(mine.token), await loadUserFromToken(theirs.token)].filter((a) => a === null);
    // Both rows carried the same reset token above; exactly one account was reset.
    expect(revoked).toHaveLength(1);
  });
});
