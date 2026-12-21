// Picker option lists for a character sheet.
//
// The sheet's page data carries only the picker entries the sheet names; a
// picker (feat, item, spell, subclass, background) fetches its whole list
// here the first time it opens. Visibility is the sheet's: global rows, the
// character owner's homebrew and subscriptions, and the given campaign's
// pack grants (see $lib/server/content/picker-options).
//
// Audience: the whole list is for those who can edit the sheet (it only
// feeds "add" pickers). `slugs=` — entries an edit brought onto the sheet,
// with their description prose for the sheet's hovers — is for anyone who
// may view it, like the page data it tops up. The campaign rule is the
// content route's (see $lib/server/content/character-scope).

import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { CharacterOptionsQuery, CharacterOptionsResponse, Uuid } from '$lib/server/api/schemas';
import { parseParams, parseSearch } from '$lib/server/api/validate';
import { requireUser } from '$lib/server/auth/guards';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import { authorizeCharacterContentScope } from '$lib/server/content/character-scope';
import { pickerOptions, resolvePickerScope } from '$lib/server/content/picker-options';
import type { RequestHandler } from './$types';

const Params = z.object({ id: Uuid });

export const GET: RequestHandler = async ({ params, url, locals }) => {
  const user = requireUser(locals);
  const { id } = parseParams(params, Params);
  const { kind, slugs, campaignId } = parseSearch(url, CharacterOptionsQuery);

  const { ownerUserId, canWrite } = await authorizeCharacterContentScope(user, id, campaignId);
  if (!slugs && !canWrite) throw error(403, 'only editors of this character can list options');

  const scope = await resolvePickerScope({ ownerUserId, campaignId });
  const options = await pickerOptions(
    scope,
    kind,
    slugs ? { slugs: slugs.split(','), described: true } : { described: false }
  );
  return json({ kind, options });
};

export const _openapi: RouteOpenApi = {
  GET: {
    summary: 'List a character sheet’s picker options',
    description:
      'Every feat, item, spell, subclass or background the character’s pickers may offer, resolved ' +
      'through its content scope (global rows, the owner’s homebrew and subscriptions, and the given ' +
      'campaign’s pack grants), without description prose. Editors only. With `slugs`, just those ' +
      'entries with their prose — any viewer of the character.',
    params: Params,
    query: CharacterOptionsQuery,
    response: CharacterOptionsResponse,
    errors: [
      { status: 403, description: 'Not allowed to view (or, for the whole list, edit) this character or campaign' },
      { status: 404, description: 'Character not found, or not in that campaign' }
    ]
  }
};
