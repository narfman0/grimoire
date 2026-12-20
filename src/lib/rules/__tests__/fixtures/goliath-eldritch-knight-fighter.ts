// Test re-export: real character data lives in $lib/fixtures/party/ so both
// the test suite and the sheet preview pages can share it.
//
// Pass packs loaded with `loadAllPacks({ srdWins: true })`: Dratheous's refs
// carry no author hint, so in production an SRD row (Polearm Master, Lucky,
// Goliath…) resolves before any imported pack row of the same slug.

import type { ContentLookup, ContentRow } from '../../types';

export { CHARACTER } from '$lib/fixtures/party/goliath-eldritch-knight-fighter';

export function makeLookup(packs: Map<string, ContentRow>): ContentLookup {
  return (ref) => packs.get(`${ref.kind}/${ref.slug}`);
}
