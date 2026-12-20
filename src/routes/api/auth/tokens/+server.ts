// Personal API tokens of the signed-in user: list them, make one.
//
// These routes are for a person in a browser. A request authenticated by a
// token never gets here: no scope names them (auth/api-tokens.ts), and
// `requireSession` says so again in case that ever changes.

import { json, error } from '@sveltejs/kit';
import { parseJson } from '$lib/server/api/validate';
import { ApiTokenCreate, ApiTokenCreated, ApiTokenList } from '$lib/server/api/schemas';
import { requireSession } from '$lib/server/auth/guards';
import { isRateLimited, rateLimitMax } from '$lib/server/auth/rate-limit';
import { logAuthEvent } from '$lib/server/auth/audit-log';
import { TooManyTokens, createApiToken, listApiTokens, scopesFor } from '$lib/server/auth/api-tokens';
import type { RequestHandler } from './$types';

const DAY_MS = 24 * 60 * 60 * 1000;

export const GET: RequestHandler = async ({ locals }) => {
  const user = requireSession(locals);
  return json({ tokens: await listApiTokens(user.id) });
};

export const POST: RequestHandler = async ({ request, locals, getClientAddress }) => {
  const user = requireSession(locals);
  const body = await parseJson(request, ApiTokenCreate);
  const allowed = scopesFor(user.isAdmin);
  if (body.scopes.some((s) => !allowed.includes(s))) throw error(403, 'that scope is for admins');
  if (isRateLimited(`api-token-create:${user.id}`, rateLimitMax('api-token-create', 10), 60 * 60 * 1000)) {
    throw error(429, 'too many tokens made at once; try again in an hour');
  }

  try {
    const { token, info } = await createApiToken({
      userId: user.id,
      name: body.name,
      scopes: body.scopes,
      expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * DAY_MS) : null
    });
    await logAuthEvent({
      userId: user.id,
      action: 'api_token_created',
      ip: getClientAddress(),
      userAgent: `token=${info.id} scopes=${info.scopes.join(',')}`
    });
    return json({ ...info, token }, { status: 201 });
  } catch (err) {
    if (err instanceof TooManyTokens) {
      throw error(409, 'you have the most tokens an account can hold; revoke one first');
    }
    throw err;
  }
};

export const _openapi = {
  GET: {
    summary: 'List your personal API tokens (never the tokens themselves)',
    response: ApiTokenList,
    errors: [403]
  },
  POST: {
    summary: 'Make a personal API token',
    description:
      'The response is the only time the token is shown. Send it as `Authorization: Bearer <token>`; it reaches only the routes its scopes name.',
    body: ApiTokenCreate,
    response: ApiTokenCreated,
    status: 201,
    errors: [403, 409, 429]
  }
} as const;
