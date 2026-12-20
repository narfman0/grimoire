// GET /api/feedback/mine — the signed-in player's own reports and where
// they are. No agent notes: those are for the owner.

import { json } from '@sveltejs/kit';
import { MyFeedbackList } from '$lib/server/api/schemas';
import { requireUser } from '$lib/server/auth/guards';
import { listMyFeedback } from '$lib/server/feedback';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
  const user = requireUser(locals);
  return json({ items: await listMyFeedback(user.id) });
};

export const _openapi = {
  GET: { summary: 'Your own feedback reports and their status', response: MyFeedbackList, errors: [401] }
} as const;
