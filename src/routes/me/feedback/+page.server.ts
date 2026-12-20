import { listMyFeedback } from '$lib/server/feedback';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
  const { user } = await parent();
  return { items: await listMyFeedback(user.id) };
};
