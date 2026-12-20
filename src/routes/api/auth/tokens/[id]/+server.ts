// Revoke one of the signed-in user's personal API tokens.

import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { parseParams } from '$lib/server/api/validate';
import { Uuid } from '$lib/server/api/schemas';
import { requireSession } from '$lib/server/auth/guards';
import { logAuthEvent } from '$lib/server/auth/audit-log';
import { revokeApiToken } from '$lib/server/auth/api-tokens';
import type { RequestHandler } from './$types';

const Params = z.object({ id: Uuid });

export const DELETE: RequestHandler = async ({ params, locals, getClientAddress }) => {
  const user = requireSession(locals);
  const { id } = parseParams(params, Params);
  // Someone else's token and no token at all look the same from outside.
  if (!(await revokeApiToken(user.id, id))) throw error(404, 'token not found');
  await logAuthEvent({
    userId: user.id,
    action: 'api_token_revoked',
    ip: getClientAddress(),
    userAgent: `token=${id}`
  });
  return new Response(null, { status: 204 });
};

export const _openapi = {
  DELETE: {
    summary: 'Revoke a personal API token',
    params: Params,
    status: 204,
    errors: [403, 404]
  }
} as const;
