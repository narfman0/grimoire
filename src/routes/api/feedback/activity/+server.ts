// GET /api/feedback/activity — is anyone using the app right now? The agent
// worker checks this before it pushes a release (a push deploys and restarts
// the one machine). Admin; the `feedback:agent` token reaches it. In memory:
// a restart resets it (server/activity.ts).

import { json, error } from '@sveltejs/kit';
import { FeedbackActivity } from '$lib/server/api/schemas';
import { requireUser } from '$lib/server/auth/guards';
import { activitySummary } from '$lib/server/activity';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
  const user = requireUser(locals);
  if (!user.isAdmin) throw error(403, 'admin only');
  return json(activitySummary());
};

export const _openapi = {
  GET: {
    summary: 'Signed-in users and polled encounters over the last 15 minutes (admin)',
    response: FeedbackActivity,
    errors: [401, 403]
  }
} as const;
