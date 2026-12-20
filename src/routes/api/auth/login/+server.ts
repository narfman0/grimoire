import { json, error } from '@sveltejs/kit';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '$lib/server/db';
import { parseJson } from '$lib/server/api/validate';
import { verifyPassword } from '$lib/server/auth/passwords';
import { createSession, SESSION_COOKIE } from '$lib/server/auth/sessions';
import { clearRateLimit, isRateLimited, rateLimitMax } from '$lib/server/auth/rate-limit';
import { logAuthEvent } from '$lib/server/auth/audit-log';
import { AuthUserResponse } from '$lib/server/api/responses';
import type { RequestHandler } from './$types';

const LoginRequest = z.object({
  /** The username in any capitalisation, or the account's email address. */
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256)
});

export const _openapi = {
  POST: {
    summary: 'Log in with username (any case) or email, and password',
    body: LoginRequest,
    response: AuthUserResponse,
    public: true,
    errors: [
      { status: 401, description: 'Invalid credentials' },
      { status: 423, description: 'Account temporarily locked after repeated failures' },
      429
    ]
  }
} as const;

const MAX_FAILED = 10;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export const POST: RequestHandler = async ({ request, cookies, getClientAddress }) => {
  const ip = getClientAddress();
  const ua = request.headers.get('user-agent') ?? undefined;

  // Per client address (Fly-Client-IP, via ADDRESS_HEADER in fly.toml), and
  // cleared by a successful login: it counts attempts since the last one
  // that worked, so a table of players on one home network can all sign in.
  const limitKey = `login:${ip}`;
  if (isRateLimited(limitKey, rateLimitMax('login', 10), 15 * 60 * 1000)) {
    throw error(429, 'too many requests');
  }

  const { username: login, password } = await parseJson(request, LoginRequest);
  // Usernames are matched without regard to case (phones capitalise the first
  // letter), and an address with @ is matched against the email instead.
  // Usernames cannot contain @, so the two never overlap.
  const byLogin = login.includes('@')
    ? sql`lower(${schema.users.email}) = ${login.toLowerCase()}`
    : sql`lower(${schema.users.username}) = ${login.toLowerCase()}`;

  const rows = await db
    .select({
      id: schema.users.id,
      passwordHash: schema.users.passwordHash,
      username: schema.users.username,
      failedLoginCount: schema.users.failedLoginCount,
      lockedUntil: schema.users.lockedUntil
    })
    .from(schema.users)
    .where(byLogin)
    .limit(1);

  if (rows.length === 0) {
    await logAuthEvent({ action: 'login_failure', ip, userAgent: ua });
    throw error(401, 'invalid credentials');
  }

  const user = rows[0];

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await logAuthEvent({ userId: user.id, action: 'login_locked', ip, userAgent: ua });
    throw error(423, 'account temporarily locked — try again later');
  }

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const newCount = user.failedLoginCount + 1;
    const lockedUntil = newCount >= MAX_FAILED ? new Date(Date.now() + LOCK_DURATION_MS) : null;
    await db
      .update(schema.users)
      .set({ failedLoginCount: newCount, lockedUntil })
      .where(eq(schema.users.id, user.id));
    await logAuthEvent({ userId: user.id, action: 'login_failure', ip, userAgent: ua });
    throw error(401, 'invalid credentials');
  }

  await db
    .update(schema.users)
    .set({ failedLoginCount: 0, lockedUntil: null })
    .where(eq(schema.users.id, user.id));

  clearRateLimit(limitKey);
  await createSession(user.id, cookies);
  await logAuthEvent({ userId: user.id, action: 'login_success', ip, userAgent: ua });

  return json({ id: user.id, username: user.username });
};
