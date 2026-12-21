import { error } from '@sveltejs/kit';
import { PARTY } from '$lib/fixtures/party';
import { buildContentLookup, serializeDerived } from '$lib/server/content/lookup';
import { deriveWithClosure } from '$lib/server/content/closure';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
  const entry = PARTY[params.slug as keyof typeof PARTY];
  if (!entry) throw error(404, 'no fixture with that slug');

  const { lookup, map } = await buildContentLookup();
  // Read-only preview: the closure is everything the sheet will ever read.
  const { derived, closure } = deriveWithClosure(entry.character, lookup, map);

  return {
    slug: entry.slug,
    label: entry.label,
    character: entry.character,
    derived: serializeDerived(derived),
    contentMap: closure.contentMap,
    allSlugs: Object.keys(PARTY),
    // Tab text: the name half of each fixture's label ("Ogila — Orc …").
    tabs: Object.values(PARTY).map((p) => ({ slug: p.slug, label: p.label.split(' — ')[0] }))
  };
};
