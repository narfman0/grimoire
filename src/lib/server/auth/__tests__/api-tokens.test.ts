import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { setupTestDb, schema } from '../../__tests__/test-db';
import { makeEvent } from '../../__tests__/test-event';
import { resetRateLimitState } from '../rate-limit';
import { createSession, SESSION_COOKIE } from '../sessions';
import { authenticate } from '../request-auth';
import {
  MAX_TOKENS_PER_USER,
  SCOPES,
  TOKEN_PREFIX,
  TooManyTokens,
  bearerToken,
  createApiToken,
  hashToken,
  listApiTokens,
  loadUserFromToken,
  revokeAllApiTokens,
  revokeApiToken,
  scopesAllow
} from '../api-tokens';
import { scopeRoutes } from '../token-scopes';
import type { Cookies } from '@sveltejs/kit';

const IMPORT = '/api/homebrew/import';

async function seedUser(db: ReturnType<typeof setupTestDb>, username = 'alice', isAdmin = false) {
  const id = crypto.randomUUID();
  await db.insert(schema.users).values({ id, username, passwordHash: 'salt:hash', isAdmin, createdAt: new Date() });
  return id;
}

const make = (userId: string, over: Partial<Parameters<typeof createApiToken>[0]> = {}) =>
  createApiToken({ userId, name: 'publisher', scopes: ['content:import'], expiresAt: null, ...over });

describe('personal API tokens', () => {
  let db: ReturnType<typeof setupTestDb>;
  beforeEach(() => {
    db = setupTestDb();
    resetRateLimitState();
  });
  afterEach(() => vi.useRealTimers());

  it('stores only a hash, and resolves the token to its owner', async () => {
    const userId = await seedUser(db);
    const { token, info } = await make(userId);

    expect(token.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(token.length).toBeGreaterThan(40);
    const [row] = await db.select().from(schema.apiTokens);
    expect(row.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(info.prefix).toBe(token.slice(0, 10));

    const auth = await loadUserFromToken(token);
    expect(auth?.user).toMatchObject({ id: userId, username: 'alice' });
    expect(auth?.scopes).toEqual(['content:import']);
  });

  it('knows nothing of a wrong, altered, revoked or expired token', async () => {
    const userId = await seedUser(db);
    const { token, info } = await make(userId);
    expect(await loadUserFromToken(token + 'x')).toBeNull();
    expect(await loadUserFromToken(token.slice(TOKEN_PREFIX.length))).toBeNull();
    expect(await loadUserFromToken(hashToken(token))).toBeNull();

    const expiring = await make(userId, { expiresAt: new Date(Date.now() + 1000) });
    expect(await loadUserFromToken(expiring.token)).not.toBeNull();
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 2000);
    expect(await loadUserFromToken(expiring.token)).toBeNull();
    vi.useRealTimers();

    expect(await revokeApiToken(userId, info.id)).toBe(true);
    expect(await loadUserFromToken(token)).toBeNull();
  });

  it('lists and revokes only the owner’s tokens', async () => {
    const alice = await seedUser(db);
    const bob = await seedUser(db, 'bob');
    const { info } = await make(alice);
    await make(bob, { name: 'bob’s' });

    expect((await listApiTokens(alice)).map((t) => t.name)).toEqual(['publisher']);
    expect(await revokeApiToken(bob, info.id)).toBe(false);
    expect(await listApiTokens(alice)).toHaveLength(1);

    await revokeAllApiTokens(alice);
    expect(await listApiTokens(alice)).toHaveLength(0);
    expect(await listApiTokens(bob)).toHaveLength(1);
  });

  it('dies with its user', async () => {
    const userId = await seedUser(db);
    const { token } = await make(userId);
    await db.delete(schema.users).where(eq(schema.users.id, userId));
    expect(await loadUserFromToken(token)).toBeNull();
  });

  it('caps how many an account can hold', async () => {
    const userId = await seedUser(db);
    for (let i = 0; i < MAX_TOKENS_PER_USER; i++) await make(userId, { name: `t${i}` });
    await expect(make(userId)).rejects.toBeInstanceOf(TooManyTokens);
  });

  it('records use, but not on every request', async () => {
    const userId = await seedUser(db);
    const { token, info } = await make(userId);
    expect((await listApiTokens(userId))[0].lastUsedAt).toBeNull();
    await loadUserFromToken(token);
    const first = (await listApiTokens(userId))[0].lastUsedAt;
    expect(first).not.toBeNull();
    await loadUserFromToken(token);
    expect((await listApiTokens(userId))[0].lastUsedAt).toBe(first);
    expect(info.lastUsedAt).toBeNull();
  });

  it('ignores stored scopes it does not know', async () => {
    const userId = await seedUser(db);
    const { token } = await make(userId);
    await db.update(schema.apiTokens).set({ scopes: '["__proto__","admin",7,"content:import"]' });
    expect((await loadUserFromToken(token))?.scopes).toEqual(['content:import']);
    await db.update(schema.apiTokens).set({ scopes: 'not json' });
    expect((await loadUserFromToken(token))?.scopes).toEqual([]);
  });

  it('reads only a Bearer header', () => {
    expect(bearerToken('Bearer grm_abc')).toBe('grm_abc');
    expect(bearerToken('bearer   grm_abc ')).toBe('grm_abc');
    expect(bearerToken('Basic dXNlcjpwYXNz')).toBeNull();
    expect(bearerToken('Bearer')).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});

describe('what a token reaches', () => {
  it('is only the routes its scopes name', () => {
    expect(scopesAllow(['content:import'], 'POST', IMPORT)).toBe(true);
    expect(scopesAllow(['content:import'], 'post', IMPORT)).toBe(true);
    expect(scopesAllow(['content:import'], 'GET', IMPORT)).toBe(false);
    expect(scopesAllow(['content:import'], 'POST', '/api/characters')).toBe(false);
    expect(scopesAllow(['content:import'], 'POST', '/api/auth/tokens')).toBe(false);
    expect(scopesAllow(['content:import'], 'POST', null)).toBe(false);
    expect(scopesAllow([], 'POST', IMPORT)).toBe(false);
    expect(scopesAllow(['no-such-scope', '__proto__'], 'POST', IMPORT)).toBe(false);
  });

  it('gives characters:sync exactly the D&D Beyond sync routes', () => {
    expect([...scopeRoutes('characters:sync')].sort()).toEqual(
      [
        'GET /api/characters',
        'POST /api/characters',
        'GET /api/characters/[id]',
        'PATCH /api/characters/[id]',
        'POST /api/campaigns/[code]/characters'
      ].sort()
    );
    expect(SCOPES['characters:sync'].adminOnly).toBe(true);
    const sync = ['characters:sync'];
    expect(scopesAllow(sync, 'PATCH', '/api/characters/[id]')).toBe(true);
    for (const [method, route] of [
      ['PUT', '/api/characters/[id]'],
      ['DELETE', '/api/characters/[id]'],
      ['POST', '/api/characters/[id]/vitals'],
      ['GET', '/api/characters/[id]/content'],
      ['DELETE', '/api/campaigns/[code]/characters'],
      ['GET', '/api/campaigns/[code]/characters'],
      ['POST', '/api/homebrew/import'],
      ['GET', '/api/feedback'],
      ['GET', '/api/auth/tokens'],
      ['POST', '/api/auth/tokens']
    ] as const) {
      expect(scopesAllow(sync, method, route), `${method} ${route}`).toBe(false);
    }
  });

  // A scope that names a route which does not exist would be a token that
  // silently does nothing; one that names an account route would let a token
  // mint tokens or change the password.
  it('names real routes, and never an account route', () => {
    const source = readFileSync('src/lib/server/auth/token-scopes.ts', 'utf8');
    const named = [...source.matchAll(/'(GET|POST|PUT|PATCH|DELETE) (\/[^']+)'/g)];
    expect(named.length).toBeGreaterThanOrEqual(Object.keys(SCOPES).length);
    for (const [, method, route] of named) {
      expect(route.startsWith('/api/auth/'), `${route} is an account route`).toBe(false);
      const file = `src/routes${route}/+server.ts`;
      expect(existsSync(file), `${file} exists`).toBe(true);
      expect(readFileSync(file, 'utf8')).toMatch(new RegExp(`export const ${method}\\b`));
    }
  });
});

describe('authenticate', () => {
  let db: ReturnType<typeof setupTestDb>;
  beforeEach(() => {
    db = setupTestDb();
    resetRateLimitState();
  });

  /** An event that also carries a live session cookie for `sessionUser`. */
  async function eventFor(opts: {
    token?: string;
    sessionUser?: string;
    method?: string;
    routeId?: string;
  }) {
    const store = new Map<string, string>();
    const cookies = {
      get: (n: string) => store.get(n),
      set: (n: string, v: string) => store.set(n, v),
      delete: (n: string) => store.delete(n),
      serialize: () => '',
      getAll: () => []
    } as unknown as Cookies;
    if (opts.sessionUser) await createSession(opts.sessionUser, cookies);
    const event = makeEvent({
      method: opts.method ?? 'POST',
      routeId: opts.routeId ?? IMPORT,
      headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {}
    });
    event.cookies = cookies;
    expect(store.has(SESSION_COOKIE)).toBe(Boolean(opts.sessionUser));
    return event;
  }

  it('signs a session in by its cookie when there is no token', async () => {
    const userId = await seedUser(db);
    const event = await eventFor({ sessionUser: userId, routeId: '/api/characters', method: 'GET' });
    expect(await authenticate(event)).toBeNull();
    expect(event.locals.user?.id).toBe(userId);
    expect(event.locals.apiToken).toBeUndefined();
  });

  it('lets a token reach a route in its scopes, as its owner', async () => {
    const userId = await seedUser(db);
    const { token, info } = await make(userId);
    const event = await eventFor({ token });
    expect(await authenticate(event)).toBeNull();
    expect(event.locals.user?.id).toBe(userId);
    expect(event.locals.apiToken).toEqual({ id: info.id, scopes: ['content:import'] });
  });

  it('refuses a token on every route outside its scopes', async () => {
    const admin = await seedUser(db, 'narfman0', true);
    const { token } = await make(admin);
    for (const [method, routeId] of [
      ['GET', '/api/characters'],
      ['POST', '/api/auth/tokens'],
      ['DELETE', '/api/auth/tokens/[id]'],
      ['POST', '/api/auth/change-password'],
      ['GET', IMPORT],
      ['GET', '/admin'],
      ['GET', '/me/tokens']
    ] as const) {
      const event = await eventFor({ token, method, routeId });
      const res = await authenticate(event);
      expect(res?.status, `${method} ${routeId}`).toBe(403);
      expect(event.locals.user).toBeNull();
    }
  });

  it('honours an admin-only scope only while its user is an admin', async () => {
    const admin = await seedUser(db, 'narfman0', true);
    const { token, info } = await make(admin, { scopes: ['characters:sync', 'content:import'] });
    const sync = { method: 'PATCH', routeId: '/api/characters/[id]' };

    const before = await eventFor({ token, ...sync });
    expect(await authenticate(before)).toBeNull();
    expect(before.locals.user).toMatchObject({ id: admin, isAdmin: true });

    await db.update(schema.users).set({ isAdmin: false }).where(eq(schema.users.id, admin));
    const after = await eventFor({ token, ...sync });
    expect((await authenticate(after))?.status).toBe(403);
    expect(after.locals.user).toBeNull();
    // The scopes that need no admin keep working, and only those are carried.
    const imp = await eventFor({ token });
    expect(await authenticate(imp)).toBeNull();
    expect(imp.locals.apiToken).toEqual({ id: info.id, scopes: ['content:import'] });
  });

  it('answers 401 to an unknown token and never falls back to the session', async () => {
    const userId = await seedUser(db);
    const event = await eventFor({ token: 'grm_' + 'a'.repeat(43), sessionUser: userId });
    const res = await authenticate(event);
    expect(res?.status).toBe(401);
    expect(res?.headers.get('www-authenticate')).toBe('Bearer');
    expect(event.locals.user).toBeNull();
  });

  it('judges a request with a token by the token, not by its session', async () => {
    const admin = await seedUser(db, 'narfman0', true);
    const bob = await seedUser(db, 'bob');
    const { token } = await make(bob);
    // Bob's token alongside the admin's session cookie: still only Bob,
    // still only what the token's scopes name.
    const inScope = await eventFor({ token, sessionUser: admin });
    expect(await authenticate(inScope)).toBeNull();
    expect(inScope.locals.user?.id).toBe(bob);
    const outside = await eventFor({ token, sessionUser: admin, method: 'GET', routeId: '/api/characters' });
    expect((await authenticate(outside))?.status).toBe(403);
    expect(outside.locals.user).toBeNull();
  });

  it('slows down guessing', async () => {
    let last = 0;
    for (let i = 0; i < 21; i++) {
      const res = await authenticate(await eventFor({ token: `grm_guess${i}` }));
      last = res?.status ?? 0;
    }
    expect(last).toBe(429);
  });
});
