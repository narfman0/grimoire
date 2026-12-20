// Live push for campaign members — the party view's SSE stream. See
// $lib/server/live/sse for the wire format and $lib/server/live/bus for the
// single-machine caveat. The 2 s dashboard poll stays as the fallback.

import { z } from 'zod';
import { CampaignCode } from '$lib/server/api/schemas';
import { parseParams } from '$lib/server/api/validate';
import { requireMembershipByCode } from '$lib/server/auth/membership';
import { requireUser } from '$lib/server/auth/guards';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import { liveStream } from '$lib/server/live/sse';
import type { RequestHandler } from './$types';

const Params = z.object({ code: CampaignCode });

export const GET: RequestHandler = async ({ params, locals, request }) => {
  const user = requireUser(locals);
  const { code } = parseParams({ code: params.code?.toUpperCase() }, Params);
  const m = await requireMembershipByCode(user, code);
  return liveStream(m.campaignId, request.signal);
};

export const _openapi: RouteOpenApi = {
  GET: {
    summary: 'Server-sent events: live vitals changes for party members',
    description:
      '`text/event-stream`. Emits `vitals` events ({characterId, updatedAt, vitals, limits, recentOpIds, ' +
      'actor, summary, opId}) after each committed change, and a `: ping` comment every 20 s. ' +
      'Single-process: clients must keep polling GET /api/campaigns/{code}/dashboard as a fallback.',
    params: Params,
    errors: [401, 403]
  }
};
