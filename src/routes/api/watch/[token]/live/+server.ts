// Live push for a spectator link — the same `vitals` events the table view
// gets. Everything in them (party HP, slots, conditions, who changed what)
// is already on the spectator dashboard, so the token grants nothing new.
// Same rate limit on misses as the dashboard route.

import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { SpectatorToken } from '$lib/server/api/schemas';
import { parseParams } from '$lib/server/api/validate';
import { isRateLimited } from '$lib/server/auth/rate-limit';
import { findCampaignBySpectatorToken } from '$lib/server/spectator-token';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import { liveStream } from '$lib/server/live/sse';
import type { RequestHandler } from './$types';

const Params = z.object({ token: SpectatorToken });

export const GET: RequestHandler = async ({ params, request, getClientAddress }) => {
  const { token } = parseParams(params, Params);
  const campaign = await findCampaignBySpectatorToken(token);
  if (!campaign) {
    if (isRateLimited(`watch-miss:${getClientAddress()}`, 30, 15 * 60 * 1000)) {
      throw error(429, 'too many lookups — try again later');
    }
    throw error(404, 'spectator link not found or revoked');
  }
  return liveStream(campaign.id, request.signal);
};

export const _openapi: RouteOpenApi = {
  GET: {
    summary: 'Server-sent events for a spectator link (no login)',
    description:
      'Same `vitals` events as GET /api/campaigns/{code}/live. The stream does not notice a revoked ' +
      'link until it reconnects; the dashboard poll does.',
    params: Params,
    public: true,
    errors: [
      { status: 404, description: 'Unknown or revoked link' },
      { status: 429, description: 'Too many failed lookups' }
    ]
  }
};
