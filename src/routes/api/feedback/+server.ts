// POST /api/feedback — a signed-in player reports a bug or an idea.
// GET  /api/feedback — the queue, for the owner and the agent worker (admin).
// docs/feedback-flow.md.

import { json, error } from '@sveltejs/kit';
import { parseJson } from '$lib/server/api/validate';
import { FeedbackCreate, FeedbackCreated, FeedbackList, FeedbackStatus } from '$lib/server/api/schemas';
import { requireUser } from '$lib/server/auth/guards';
import { isRateLimited, rateLimitMax } from '$lib/server/auth/rate-limit';
import { createFeedback, FeedbackFollowUpInvalid, listFeedback } from '$lib/server/feedback';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
  const user = requireUser(locals);
  const body = await parseJson(request, FeedbackCreate);
  if (isRateLimited(`feedback:${user.id}`, rateLimitMax('feedback', 5), 60 * 60 * 1000)) {
    throw error(429, 'too much feedback at once; try again in an hour');
  }
  let filed;
  try {
    filed = createFeedback({
      kind: body.kind,
      message: body.message,
      page: body.page,
      userAgent: body.userAgent,
      reporterId: user.id,
      followUpOf: body.followUpOf
    });
  } catch (err) {
    if (err instanceof FeedbackFollowUpInvalid) throw error(400, err.message);
    throw err;
  }
  return json(filed, { status: 201 });
};

export const GET: RequestHandler = async ({ locals, url }) => {
  const user = requireUser(locals);
  if (!user.isAdmin) throw error(403, 'admin only');
  const raw = url.searchParams.get('status');
  const statuses = raw ? raw.split(',').map((s) => FeedbackStatus.safeParse(s.trim())) : [];
  if (statuses.some((s) => !s.success)) throw error(400, 'unknown status');
  const items = await listFeedback({
    statuses: statuses.map((s) => s.data!),
    withEvents: url.searchParams.get('events') === '1'
  });
  return json({ items });
};

export const _openapi = {
  POST: {
    summary: 'Send feedback (bug report or idea)',
    body: FeedbackCreate,
    response: FeedbackCreated,
    status: 201,
    errors: [400, 401, 429]
  },
  GET: {
    summary: 'The feedback queue, oldest first (admin). `?status=new,queued` filters; `?events=1` adds history.',
    response: FeedbackList,
    errors: [400, 401, 403]
  }
} as const;
