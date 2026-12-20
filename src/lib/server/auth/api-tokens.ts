// Personal API tokens: a script acts as its owner without the owner's
// password (`Authorization: Bearer grm_...`).
//
// Two rules keep a token from being as dangerous as the password it
// replaces:
//
//   1. A token reaches only the routes its scopes name (SCOPE_ROUTES). The
//      check is in hooks.server.ts, before any handler runs, and it denies by
//      default: a new route is out of reach of every token until a scope
//      lists it. No scope lists the token routes themselves, so a token can
//      never make or revoke tokens.
//   2. Only the SHA-256 of a token is stored. The token is 256 random bits,
//      so a fast hash is enough: there is nothing to guess.

import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import type { SessionUser } from '$lib/server/auth/sessions';
import { isScope, type Scope } from '$lib/server/auth/token-scopes';

export { SCOPES, SCOPE_NAMES, scopesAllow, scopesFor, type Scope } from '$lib/server/auth/token-scopes';

export const TOKEN_PREFIX = 'grm_';
export const MAX_TOKENS_PER_USER = 20;
/** How stale `lastUsedAt` may be: a busy script should not write a row on
 *  every request. */
const LAST_USED_RESOLUTION_MS = 60 * 1000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** The token from an `Authorization: Bearer ...` header, or null when the
 *  request does not carry one. */
export function bearerToken(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
  return m ? m[1] : null;
}

function parseScopes(raw: string): Scope[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isScope);
  } catch {
    return [];
  }
}

export interface ApiTokenInfo {
  id: string;
  name: string;
  prefix: string;
  scopes: Scope[];
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
}

function info(row: typeof schema.apiTokens.$inferSelect): ApiTokenInfo {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: parseScopes(row.scopes),
    createdAt: row.createdAt.getTime(),
    expiresAt: row.expiresAt ? row.expiresAt.getTime() : null,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.getTime() : null
  };
}

export class TooManyTokens extends Error {}

/** Make a token. The returned `token` is the only copy there will ever be. */
export async function createApiToken(opts: {
  userId: string;
  name: string;
  scopes: Scope[];
  expiresAt: Date | null;
}): Promise<{ token: string; info: ApiTokenInfo }> {
  const existing = await db
    .select({ id: schema.apiTokens.id })
    .from(schema.apiTokens)
    .where(eq(schema.apiTokens.userId, opts.userId));
  if (existing.length >= MAX_TOKENS_PER_USER) throw new TooManyTokens();

  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const row = {
    id: crypto.randomUUID(),
    userId: opts.userId,
    name: opts.name,
    tokenHash: hashToken(token),
    prefix: token.slice(0, TOKEN_PREFIX.length + 6),
    scopes: JSON.stringify([...new Set(opts.scopes)]),
    expiresAt: opts.expiresAt,
    lastUsedAt: null,
    createdAt: new Date()
  };
  await db.insert(schema.apiTokens).values(row);
  return { token, info: info(row) };
}

export async function listApiTokens(userId: string): Promise<ApiTokenInfo[]> {
  const rows = await db
    .select()
    .from(schema.apiTokens)
    .where(eq(schema.apiTokens.userId, userId))
    .orderBy(desc(schema.apiTokens.createdAt));
  return rows.map(info);
}

/** Revoke one of the user's own tokens. False when it is not theirs. */
export async function revokeApiToken(userId: string, id: string): Promise<boolean> {
  const gone = await db
    .delete(schema.apiTokens)
    .where(and(eq(schema.apiTokens.id, id), eq(schema.apiTokens.userId, userId)))
    .returning({ id: schema.apiTokens.id });
  return gone.length > 0;
}

export async function revokeAllApiTokens(userId: string): Promise<void> {
  await db.delete(schema.apiTokens).where(eq(schema.apiTokens.userId, userId));
}

export interface TokenAuth {
  user: SessionUser;
  tokenId: string;
  scopes: Scope[];
}

/** Who a token speaks for, or null when it is unknown or expired. */
export async function loadUserFromToken(token: string): Promise<TokenAuth | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const rows = await db
    .select({
      tokenId: schema.apiTokens.id,
      scopes: schema.apiTokens.scopes,
      expiresAt: schema.apiTokens.expiresAt,
      lastUsedAt: schema.apiTokens.lastUsedAt,
      userId: schema.users.id,
      username: schema.users.username,
      isAdmin: schema.users.isAdmin,
      email: schema.users.email,
      emailVerifiedAt: schema.users.emailVerifiedAt
    })
    .from(schema.apiTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.apiTokens.userId))
    .where(eq(schema.apiTokens.tokenHash, hashToken(token)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const now = Date.now();
  if (row.expiresAt && row.expiresAt.getTime() <= now) return null;

  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await db
      .update(schema.apiTokens)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(schema.apiTokens.id, row.tokenId));
  }
  return {
    tokenId: row.tokenId,
    scopes: parseScopes(row.scopes),
    user: {
      id: row.userId,
      username: row.username,
      isAdmin: row.isAdmin,
      email: row.email,
      emailVerified: row.emailVerifiedAt !== null
    }
  };
}
