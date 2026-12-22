// One monster row for the encounter "add monster" picker's preview.
//
// The encounter page ships the picker list as summaries only; the preview
// fetches the full row here. DM only, and scoped like the list: the
// monsters the DM's own content lookup resolves in this campaign (global
// rows, the DM's homebrew and subscriptions, the campaign's grants). Any
// other row — another user's private homebrew included — is a 404.

import { error, json } from '@sveltejs/kit';
import { CampaignMonsterParams, CampaignMonsterQuery, ContentRowSchema } from '$lib/server/api/schemas';
import { parseParams, parseSearch } from '$lib/server/api/validate';
import { requireUser } from '$lib/server/auth/guards';
import { requireMembershipByCode } from '$lib/server/auth/membership';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import { monsterRowFor } from '$lib/server/encounter/monster-options';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url, locals }) => {
  const user = requireUser(locals);
  const { code, slug } = parseParams(
    { code: params.code.toUpperCase(), slug: params.slug },
    CampaignMonsterParams
  );
  const { author } = parseSearch(url, CampaignMonsterQuery);
  const m = await requireMembershipByCode(user, code);
  if (m.role !== 'dm') throw error(403, 'only the DM can browse the monster catalog');

  const row = await monsterRowFor(user.id, m.campaignId, slug, author ?? null);
  if (!row) throw error(404, 'monster not found');
  return json(row);
};

export const _openapi: RouteOpenApi = {
  GET: {
    summary: 'Get one monster from the DM’s campaign catalog',
    description:
      'The full row of a monster the encounter picker lists: one the DM resolves in this campaign ' +
      '(global rows, the DM’s homebrew and subscriptions, the campaign’s author and pack grants). DM only.',
    params: CampaignMonsterParams,
    query: CampaignMonsterQuery,
    response: ContentRowSchema,
    errors: [
      { status: 403, description: 'Not the DM of this campaign' },
      { status: 404, description: 'No such monster in the DM’s campaign scope' }
    ]
  }
};
