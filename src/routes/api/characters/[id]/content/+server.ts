// On-demand content for a character sheet.
//
// The sheet ships only its content closure (the groups derive() read at load
// time — see $lib/rules/content-closure). When an edit makes the client's
// derive() ask for a group it wasn't shipped (a new item, feat, spell,
// species…), the page fetches that group here and re-derives. Rows resolve
// through the same lookup the page used — the character owner's scope plus
// the given campaign's grants — so this can't reach anything the page
// couldn't.
//
// Audience: anyone who may view the character. `campaignId` must be a
// campaign the character is linked to that the viewer belongs to (or any
// linked campaign for the owner, an admin or a DM who can write it).

import { json } from '@sveltejs/kit';
import { z } from 'zod';
import {
  CharacterContentQuery,
  CharacterContentResponse,
  Uuid
} from '$lib/server/api/schemas';
import { parseParams, parseSearch } from '$lib/server/api/validate';
import { requireUser } from '$lib/server/auth/guards';
import { authorizeCharacterContentScope } from '$lib/server/content/character-scope';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import { buildContentLookup } from '$lib/server/content/lookup';
import { closureOf } from '$lib/server/content/closure';
import type { RequestHandler } from './$types';

const Params = z.object({ id: Uuid });

export const GET: RequestHandler = async ({ params, url, locals }) => {
  const user = requireUser(locals);
  const { id } = parseParams(params, Params);
  const { groups, campaignId } = parseSearch(url, CharacterContentQuery);

  const { ownerUserId } = await authorizeCharacterContentScope(user, id, campaignId);

  const { map } = await buildContentLookup(ownerUserId ?? undefined, campaignId);
  return json(closureOf(map, new Set(groups.split(','))));
};

export const _openapi: RouteOpenApi = {
  GET: {
    summary: 'Fetch content rows a character sheet needs',
    description:
      'Every row of each requested kind/slug group, resolved through the character’s content scope ' +
      '(owner, subscriptions, and the given campaign’s grants). The sheet ships only the groups it ' +
      'reads at load and fetches the rest here when an edit needs them.',
    params: Params,
    query: CharacterContentQuery,
    response: CharacterContentResponse,
    errors: [
      { status: 403, description: 'Not allowed to view this character or campaign' },
      { status: 404, description: 'Character not found, or not in that campaign' }
    ]
  }
};
