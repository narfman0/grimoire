// /admin/feedback — every report with its history; the owner's view of the
// queue the agent worker works (docs/feedback-flow.md).

import { listFeedback } from '$lib/server/feedback';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const items = await listFeedback({ withEvents: true, limit: 500 });
  return { items: items.reverse() };
};
