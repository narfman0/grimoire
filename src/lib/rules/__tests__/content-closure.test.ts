// The content closure holds everything derive() needs: for every party
// fixture, derive against a lookup restricted to the recorded closure (with
// unrendered descriptions stripped) equals derive against the full map, and
// the restricted lookup is never asked for a group it doesn't hold.

import { describe, it, expect } from 'vitest';
import { PARTY } from '$lib/fixtures/party';
import { derive } from '../derive';
import { serializeDerivedClient } from '../serialize-derived';
import { contentMapKey, lookupFromMap, type ContentRow } from '../types';
import {
  closureLookup,
  contentGroupKey,
  recordingLookup,
  restrictMap,
  stripUnrenderedDescriptions
} from '../content-closure';
import { loadAllPacks } from './setup/load-packs';

const PACKS = loadAllPacks();

/** The packs as a production-shaped map (global rows, author '_'), plus a
 *  second author's copy of every row with poisoned data: the full lookup
 *  never picks those for an un-stamped ref, and neither may the closure. */
function fullMap(): Record<string, ContentRow> {
  const map: Record<string, ContentRow> = {};
  for (const row of PACKS.values()) map[contentMapKey(row.kind, row.slug, null)] = row;
  for (const row of PACKS.values()) {
    map[contentMapKey(row.kind, row.slug, 'someone-else')] = {
      ...row,
      data: { poisoned: true }
    };
  }
  return map;
}

describe('content closure', () => {
  const map = fullMap();
  const total = Object.keys(map).length;

  for (const [slug, { character }] of Object.entries(PARTY)) {
    it(`${slug}: derive over the closure equals derive over the full map`, () => {
      const full = serializeDerivedClient(derive(character, lookupFromMap(map)));
      const rec = recordingLookup(lookupFromMap(map));
      const recorded = serializeDerivedClient(derive(character, rec.lookup));
      expect(recorded).toEqual(full);

      const closure = stripUnrenderedDescriptions(restrictMap(map, rec.groups));
      const missing: string[] = [];
      const restricted = closureLookup(closure, rec.groups, (g) => missing.push(g));
      const again = serializeDerivedClient(derive(character, restricted));

      expect(missing).toEqual([]);
      expect(JSON.stringify(again)).toBe(JSON.stringify(full));
      // …and it is a small slice of the corpus.
      expect(Object.keys(closure).length).toBeLessThan(total / 4);
    });
  }

  it('a group shipped whole resolves every ref like the full map', () => {
    const row = (tag: string): ContentRow => ({
      kind: 'item',
      slug: 'x',
      version: 1,
      source: 't',
      name: tag,
      data: { description: 'prose', tag }
    });
    // No global row: an un-stamped ref takes the first owner row in order.
    const full: Record<string, ContentRow> = {
      [contentMapKey('item', 'other', null)]: { ...row('other'), slug: 'other' },
      [contentMapKey('item', 'x', 'a')]: row('a'),
      [contentMapKey('item', 'x', 'b')]: row('b')
    };
    const groups = new Set([contentGroupKey('item', 'x')]);
    const closure = restrictMap(full, groups);
    expect(Object.keys(closure)).toEqual(['item/x/a', 'item/x/b']);
    const lk = closureLookup(closure, groups, () => {});
    for (const ref of [
      { kind: 'item', slug: 'x' },
      { kind: 'item', slug: 'x', authorUserId: 'b' },
      { kind: 'item', slug: 'x', authorUserId: 'zz' }
    ]) {
      expect(lk(ref)?.name).toBe(lookupFromMap(full)(ref)?.name);
    }
    const seen: string[] = [];
    expect(closureLookup(closure, groups, (g) => seen.push(g))({ kind: 'item', slug: 'other' })).toBeUndefined();
    expect(seen).toEqual(['item/other']);
  });

  it('strips top-level descriptions except kinds and groups the sheet renders', () => {
    const mk = (kind: string, slug: string): ContentRow => ({
      kind,
      slug,
      version: 1,
      source: 't',
      name: slug,
      data: { description: 'prose', activations: [{ description: 'nested stays' }] }
    });
    const out = stripUnrenderedDescriptions(
      {
        'feat/a/_': mk('feat', 'a'),
        'feature/rage/_': mk('feature', 'rage'),
        'class/barbarian/_': mk('class', 'barbarian'),
        'condition/prone/_': mk('condition', 'prone')
      },
      new Set(['feature/rage'])
    );
    expect(out['feat/a/_'].data.description).toBeUndefined();
    expect(out['feat/a/_'].data.activations).toEqual([{ description: 'nested stays' }]);
    expect(out['feature/rage/_'].data.description).toBe('prose');
    expect(out['class/barbarian/_'].data.description).toBe('prose');
    expect(out['condition/prone/_'].data.description).toBe('prose');
  });
});
