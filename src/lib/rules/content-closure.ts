// Content closure: the slice of a content map one character page needs.
//
// The server derives a character against its full content lookup (the
// whole SRD plus every row its owner and campaign can see — for an owner
// with imported books that is thousands of rows). The client re-runs
// derive() on every edit, so it needs every row derive() reads — but only
// those. Rather than hand-list which kinds derive touches, the server wraps
// the lookup and records every (kind, slug) *group* it is asked for, hits
// and misses alike, and ships every row of those groups.
//
// The unit is the group (all authors' rows for one kind+slug), not the
// single resolved row: `lookupFromMap` resolves a ref against the other
// rows of its group (exact author → global row → first owner row in map
// order), so a group shipped whole, in map order, resolves every ref of
// that kind+slug exactly as the full map would. A group recorded with no
// rows is shipped as known-empty, so the client doesn't ask again.
//
// When an edit makes the client ask for a group it wasn't shipped (a new
// item, feat, species…), `closureLookup` reports it as missing and returns
// undefined; the page fetches that group from the server and re-derives.
//
// Pure + isomorphic (rules-engine purity: relative imports only).

import { lookupFromMap, type ContentLookup, type ContentRef, type ContentRow } from './types';

/** `${kind}/${slug}` — every key of a content map is `${group}/${author}`. */
export function contentGroupKey(kind: string, slug: string): string {
  return `${kind}/${slug}`;
}

/** The group a content-map key (see contentMapKey) belongs to. */
export function groupOfMapKey(mapKey: string): string {
  return mapKey.slice(0, mapKey.lastIndexOf('/'));
}

/** Wrap a lookup so every group it is asked for is recorded in `groups`. */
export function recordingLookup(lookup: ContentLookup): {
  lookup: ContentLookup;
  groups: Set<string>;
} {
  const groups = new Set<string>();
  return {
    groups,
    lookup: (ref: ContentRef) => {
      groups.add(contentGroupKey(ref.kind, ref.slug));
      return lookup(ref);
    }
  };
}

/** Every row of `map` in one of `groups`, in `map`'s order. */
export function restrictMap(
  map: Record<string, ContentRow>,
  groups: ReadonlySet<string>
): Record<string, ContentRow> {
  const out: Record<string, ContentRow> = {};
  for (const key in map) {
    if (groups.has(groupOfMapKey(key))) out[key] = map[key];
  }
  return out;
}

/** A lookup over a partial (closure) map that knows which groups it holds
 *  completely. Refs into a held group resolve exactly like the full map;
 *  refs into any other group call `onMissing(group)` and resolve to
 *  undefined until the caller merges that group in. */
export function closureLookup(
  map: Record<string, ContentRow>,
  groups: ReadonlySet<string>,
  onMissing: (group: string) => void
): ContentLookup {
  const base = lookupFromMap(map);
  return (ref) => {
    const group = contentGroupKey(ref.kind, ref.slug);
    if (!groups.has(group)) {
      onMissing(group);
      return undefined;
    }
    return base(ref);
  };
}

/** Kinds whose top-level `data.description` the sheet renders from the
 *  content map (identity-line hovers for class / species / background, the
 *  conditions panel). Every other row ships without it — derive() never
 *  reads a row's top-level description (only nested ones on activations,
 *  triggers, choice options, which stay), and the pickers carry their own
 *  descriptions in the option lists. */
const DESCRIBED_KINDS = new Set(['class', 'species', 'subspecies', 'background', 'condition']);

/** Drop prose the page never renders: the top-level `description` of rows
 *  outside DESCRIBED_KINDS, unless the row is in `keepDescription` (groups
 *  whose description the page shows, e.g. toggle sources). */
export function stripUnrenderedDescriptions(
  map: Record<string, ContentRow>,
  keepDescription: ReadonlySet<string> = new Set()
): Record<string, ContentRow> {
  const out: Record<string, ContentRow> = {};
  for (const key in map) {
    const row = map[key];
    if (
      DESCRIBED_KINDS.has(row.kind) ||
      keepDescription.has(groupOfMapKey(key)) ||
      !('description' in row.data)
    ) {
      out[key] = row;
      continue;
    }
    const { description: _drop, ...data } = row.data;
    out[key] = { ...row, data };
  }
  return out;
}
