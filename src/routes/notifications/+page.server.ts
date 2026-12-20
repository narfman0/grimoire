// /notifications — the signed-in user's inbox, newest first. The page marks
// everything read once it is on screen (+page.svelte), so this load still
// sees which ones were new.

import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

interface NotificationRow {
  id: string;
  type: string;
  contentKind: string | null;
  contentSlug: string | null;
  authorUsername: string | null;
  fromVersion: number | null;
  toVersion: number | null;
  feedbackNumber: number | null;
  body: string | null;
  readAt: number | null;
  createdAt: number;
}

export const load: PageServerLoad = async ({ locals, fetch, url }) => {
  if (!locals.user) throw redirect(303, `/login?next=${encodeURIComponent(url.pathname)}`);
  const res = await fetch('/api/notifications?limit=100');
  const data = (await res.json()) as { notifications: NotificationRow[] };
  return { notifications: data.notifications };
};
