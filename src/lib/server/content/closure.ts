// Server half of the content closure (see $lib/rules/content-closure): derive
// a character against its full lookup while recording what it reads, then
// ship only those groups to the page.

import { derive } from '$lib/rules';
import { COMMON_CONDITIONS } from '$lib/rules/conditions';
import {
  contentGroupKey,
  recordingLookup,
  restrictMap,
  stripUnrenderedDescriptions
} from '$lib/rules/content-closure';
import type { CharacterDocument, ContentLookup, ContentRow, Derived } from '$lib/rules/types';
import {
  claimedFeatCount,
  featuresAndTraits,
  headerInfo,
  inventoryRows,
  spellTable,
  weaponAttackRows
} from '$lib/components/sheet/sheet-model';
import { serializeDerived } from './lookup';

export interface ContentClosure {
  /** Rows of every group the page reads, in full-map order, prose trimmed. */
  contentMap: Record<string, ContentRow>;
  /** Every group `contentMap` holds completely — including groups with no
   *  rows (known misses), so the client never refetches them. */
  contentGroups: string[];
}

/** Derive `document` against `lookup` and collect the closure of `map` the
 *  character page needs: what derive() reads, what the sheet's display
 *  helpers read on first paint, and the conditions panel's rows. */
export function deriveWithClosure(
  document: CharacterDocument,
  lookup: ContentLookup,
  map: Record<string, ContentRow>
): { derived: Derived; closure: ContentClosure } {
  const rec = recordingLookup(lookup);
  const derived = derive(document, rec.lookup);
  primeSheetReads(document, derived, rec.lookup);
  return { derived, closure: closureOf(map, rec.groups, derived) };
}

/** The closure for a set of groups (the on-demand path uses this too). */
export function closureOf(
  map: Record<string, ContentRow>,
  groups: ReadonlySet<string>,
  derived?: Derived
): ContentClosure {
  // Toggle hovers show their source row's description (contentMeta).
  const keep = new Set(
    (derived?.toggles ?? []).map((t) => contentGroupKey(t.sourceContent.kind, t.sourceContent.slug))
  );
  return {
    contentMap: stripUnrenderedDescriptions(restrictMap(map, groups), keep),
    contentGroups: [...groups].sort()
  };
}

/** Run the sheet's first-paint display helpers through the recording lookup
 *  so the groups they read beyond derive() ship too. Anything missed here is
 *  still correct — the page fetches it on demand — just one round trip
 *  slower. */
function primeSheetReads(doc: CharacterDocument, derived: Derived, lookup: ContentLookup): void {
  const d = serializeDerived(derived);
  try {
    headerInfo(doc, lookup);
    inventoryRows(doc, lookup);
    claimedFeatCount(doc, lookup);
    featuresAndTraits(doc, d as unknown as Parameters<typeof featuresAndTraits>[1], lookup);
    spellTable(doc, d as unknown as Parameters<typeof spellTable>[1], lookup);
    weaponAttackRows(d as unknown as Parameters<typeof weaponAttackRows>[0], lookup);
  } catch {
    // Display helpers are best-effort here; derive() already succeeded.
  }
  for (const slug of COMMON_CONDITIONS) lookup({ kind: 'condition', slug });
  for (const c of doc.classes ?? []) lookup({ kind: 'class', slug: c.slug });
  // The inventory's item-choice controls look up every slot by its own
  // kind — 'custom' slots included, which ship as known-empty groups.
  for (const s of doc.inventory ?? []) lookup({ kind: s.contentKind, slug: s.contentSlug });
}
