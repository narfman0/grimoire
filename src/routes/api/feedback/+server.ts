// POST /api/feedback — a signed-in player reports a bug or an idea. It
// becomes a GitHub issue labelled `feedback`, which the triage workflow
// reads (docs/feedback-flow.md).

import { json, error } from '@sveltejs/kit';
import { parseJson } from '$lib/server/api/validate';
import { FeedbackCreate, FeedbackCreated } from '$lib/server/api/schemas';
import { requireUser } from '$lib/server/auth/guards';
import { isRateLimited, rateLimitMax } from '$lib/server/auth/rate-limit';
import { FeedbackUnavailable, fileFeedbackIssue } from '$lib/server/feedback';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
  const user = requireUser(locals);
  const body = await parseJson(request, FeedbackCreate);

  if (isRateLimited(`feedback:${user.id}`, rateLimitMax('feedback', 5), 60 * 60 * 1000)) {
    throw error(429, 'too much feedback at once; try again in an hour');
  }

  try {
    const filed = await fileFeedbackIssue({
      kind: body.kind,
      message: body.message,
      page: body.page,
      userAgent: body.userAgent,
      reporterId: user.id
    });
    return json(filed, { status: 201 });
  } catch (err) {
    if (err instanceof FeedbackUnavailable) throw error(503, 'feedback is unavailable right now');
    throw err;
  }
};

export const _openapi = {
  POST: {
    summary: 'Send feedback (bug report or idea); files a GitHub issue',
    body: FeedbackCreate,
    response: FeedbackCreated,
    status: 201,
    errors: [401, 429, 503]
  }
} as const;
