// lookupFromMap's un-stamped-ref fallback: an author-less ref with no global
// row resolves to the first owner row of its (kind, slug) in map order. The
// fallback is served by a lazily built prefix index; these pin it to the
// semantics of the linear `startsWith` scan it replaced.

import { describe, it, expect } from 'vitest';
import { contentMapKey, lookupFromMap, type ContentRow } from '../types';

function row(kind: string, slug: string, name: string): ContentRow {
  return { kind, slug, version: 1, source: 'homebrew', name, data: {} };
}

/** The pre-index implementation, kept as the oracle. */
function scan(map: Record<string, ContentRow>, kind: string, slug: string) {
  const prefix = `${kind}/${slug}/`;
  for (const key in map) if (key.startsWith(prefix)) return map[key];
  return undefined;
}

describe('lookupFromMap owner-row fallback', () => {
  it('resolves an un-stamped ref to the first author row in insertion order', () => {
    const map: Record<string, ContentRow> = {};
    map[contentMapKey('feat', 'alert', null)] = row('feat', 'alert', 'SRD Alert');
    map[contentMapKey('item', 'blade', 'user-b')] = row('item', 'blade', 'B blade');
    map[contentMapKey('item', 'blade', 'user-a')] = row('item', 'blade', 'A blade');
    map[contentMapKey('item', 'blade-of-x', 'user-a')] = row('item', 'blade-of-x', 'X');
    const lookup = lookupFromMap(map);
    expect(lookup({ kind: 'item', slug: 'blade' })?.name).toBe('B blade');
    expect(lookup({ kind: 'item', slug: 'blade-of-x' })?.name).toBe('X');
    // Global row still wins when present; stamped refs hit their author.
    expect(lookup({ kind: 'feat', slug: 'alert' })?.name).toBe('SRD Alert');
    expect(lookup({ kind: 'item', slug: 'blade', authorUserId: 'user-a' })?.name).toBe('A blade');
  });

  it('a miss still returns undefined', () => {
    const map = { [contentMapKey('item', 'blade', 'u')]: row('item', 'blade', 'b') };
    const lookup = lookupFromMap(map);
    expect(lookup({ kind: 'item', slug: 'blad' })).toBeUndefined();
    expect(lookup({ kind: 'item', slug: 'blade-x' })).toBeUndefined();
    expect(lookup({ kind: 'spell', slug: 'blade' })).toBeUndefined();
    // Stamped to a missing author with no global row: undefined, no fallback.
    expect(lookup({ kind: 'item', slug: 'blade', authorUserId: 'other' })).toBeUndefined();
  });

  it('matches the linear scan for every prefix, including slugs with a slash', () => {
    const map: Record<string, ContentRow> = {};
    const entries: Array<[string, string, string | null]> = [
      ['item', 'a/b', 'u1'],
      ['item', 'a', 'u2'],
      ['item', 'a/b', 'u3'],
      ['feat', 'a', null],
      ['item', 'c', 'u1'],
      ['spell', 'a', 'u1']
    ];
    for (const [k, s, a] of entries) map[contentMapKey(k, s, a)] = row(k, s, `${k}:${s}:${a}`);
    const lookup = lookupFromMap(map);
    for (const [kind, slug] of [
      ['item', 'a'],
      ['item', 'a/b'],
      ['item', 'c'],
      ['spell', 'a'],
      ['item', 'zzz'],
      ['item', 'a/b/u1']
    ]) {
      const viaGlobal = map[contentMapKey(kind, slug, null)];
      expect(lookup({ kind, slug })).toBe(viaGlobal ?? scan(map, kind, slug));
    }
  });
});
