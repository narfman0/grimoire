// One feedback report (admin): read it, or change its status and note. The
// agent worker claims a report with `{status: 'working', expectStatus:
// 'queued'}`, which answers 409 if the owner moved it meanwhile.

import { json, error } from '@sveltejs/kit';
import { z } from 'zod';
import { parseJson, parseParams } from '$lib/server/api/validate';
import { FeedbackItem, FeedbackUpdate } from '$lib/server/api/schemas';
import { requireUser } from '$lib/server/auth/guards';
import { FeedbackConflict, FeedbackNotFound, getFeedback, updateFeedback } from '$lib/server/feedback';
import type { RequestHandler } from './$types';

const Params = z.object({ number: z.coerce.number().int().positive() });

function admin(locals: App.Locals) {
  const user = requireUser(locals);
  if (!user.isAdmin) throw error(403, 'admin only');
  return user;
}

export const GET: RequestHandler = async ({ params, locals }) => {
  admin(locals);
  const { number } = parseParams(params, Params);
  const found = await getFeedback(number);
  if (!found) throw error(404, 'no such feedback');
  return json(found);
};

export const PATCH: RequestHandler = async ({ params, locals, request }) => {
  admin(locals);
  const { number } = parseParams(params, Params);
  const body = await parseJson(request, FeedbackUpdate);
  try {
    updateFeedback(number, body, locals.apiToken ? 'agent' : 'owner');
  } catch (err) {
    if (err instanceof FeedbackNotFound) throw error(404, 'no such feedback');
    if (err instanceof FeedbackConflict) throw error(409, err.message);
    throw err;
  }
  return json(await getFeedback(number));
};

export const _openapi = {
  GET: { summary: 'One feedback report with its history (admin)', params: Params, response: FeedbackItem, errors: [401, 403, 404] },
  PATCH: {
    summary: 'Change a feedback report (admin)',
    params: Params,
    body: FeedbackUpdate,
    response: FeedbackItem,
    errors: [400, 401, 403, 404, 409]
  }
} as const;
