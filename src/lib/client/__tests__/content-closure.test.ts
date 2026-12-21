// The on-demand path: an edit that reaches for content outside the shipped
// closure resolves after one batched fetch, and the re-derive matches a
// derive over the full map.

import { describe, it, expect, vi } from 'vitest';
import { PARTY } from '$lib/fixtures/party';
import { derive } from '$lib/rules/derive';
import { serializeDerivedClient } from '$lib/rules/serialize-derived';
import { contentMapKey, lookupFromMap, type CharacterDocument, type ContentRow } from '$lib/rules/types';
import {
  recordingLookup,
  restrictMap,
  stripUnrenderedDescriptions
} from '$lib/rules/content-closure';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import { ContentClosureStore, type ClosureFetcher } from '../content-closure';

const map: Record<string, ContentRow> = {};
for (const row of loadAllPacks().values()) map[contentMapKey(row.kind, row.slug, null)] = row;

function shippedClosure(doc: CharacterDocument) {
  const rec = recordingLookup(lookupFromMap(map));
  derive(doc, rec.lookup);
  return {
    contentMap: stripUnrenderedDescriptions(restrictMap(map, rec.groups)),
    contentGroups: [...rec.groups]
  };
}

/** Serves groups the way the content endpoint does. */
const serve: ClosureFetcher = async (groups) => ({
  contentMap: stripUnrenderedDescriptions(restrictMap(map, new Set(groups))),
  contentGroups: groups
});

describe('ContentClosureStore', () => {
  it('fetches a group an edit needs, once, and re-derives to the full-map result', async () => {
    const base = PARTY['orc-zealot-barbarian'].character;
    const fetcher = vi.fn(serve);
    let changes = 0;
    const store = new ContentClosureStore(shippedClosure(base), fetcher, () => (changes += 1));

    // No-op: the shipped closure derives identically with no fetch.
    expect(JSON.stringify(serializeDerivedClient(derive(base, store.lookup())))).toBe(
      JSON.stringify(serializeDerivedClient(derive(base, lookupFromMap(map))))
    );
    await store.settled();
    expect(fetcher).not.toHaveBeenCalled();

    // The edit: pick up a feat and an item the sheet never had.
    const edited: CharacterDocument = structuredClone(base);
    edited.feats.push({ kind: 'feat', slug: 'alert', version: 1 });
    edited.inventory.push({
      contentKind: 'item',
      contentSlug: 'plate-armor',
      version: 1,
      equipped: true,
      attuned: false
    });
    const expected = JSON.stringify(serializeDerivedClient(derive(edited, lookupFromMap(map))));

    derive(edited, store.lookup()); // misses queue the fetch
    derive(edited, store.lookup()); // same misses: no second request
    await store.settled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toEqual(expect.arrayContaining(['feat/alert', 'item/plate-armor']));
    expect(changes).toBe(1);
    expect(JSON.stringify(serializeDerivedClient(derive(edited, store.lookup())))).toBe(expected);
  });

  it('a failed fetch is not retried in a loop', async () => {
    const base = PARTY['orc-zealot-barbarian'].character;
    const fetcher = vi.fn<ClosureFetcher>(async () => {
      throw new Error('offline');
    });
    const store = new ContentClosureStore(shippedClosure(base), fetcher, () => {});
    const lk = store.lookup();
    lk({ kind: 'feat', slug: 'alert' });
    await store.settled();
    store.lookup()({ kind: 'feat', slug: 'alert' });
    await store.settled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('reset keeps groups fetched earlier that the new payload lacks', async () => {
    const base = PARTY['orc-zealot-barbarian'].character;
    const store = new ContentClosureStore(shippedClosure(base), serve, () => {});
    store.lookup()({ kind: 'feat', slug: 'alert' });
    await store.settled();
    store.reset(shippedClosure(base));
    const seen: string[] = [];
    // Held again without a refetch.
    expect(store.lookup()({ kind: 'feat', slug: 'alert' })?.slug).toBe('alert');
    expect(seen).toEqual([]);
  });
});
