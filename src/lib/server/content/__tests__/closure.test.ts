// deriveWithClosure: what a character page ships. Everything the sheet reads
// on first paint must be held, so loading a sheet never triggers an
// on-demand content fetch.

import { describe, it, expect } from 'vitest';
import { PARTY } from '$lib/fixtures/party';
import { contentMapKey, lookupFromMap, type ContentRow } from '$lib/rules/types';
import { closureLookup } from '$lib/rules/content-closure';
import { COMMON_CONDITIONS } from '$lib/rules/conditions';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import {
  featuresAndTraits,
  headerInfo,
  inventoryRows,
  spellTable,
  weaponAttackRows
} from '$lib/components/sheet/sheet-model';
import { deriveWithClosure } from '../closure';
import { serializeDerived } from '../lookup';

const map: Record<string, ContentRow> = {};
for (const row of loadAllPacks().values()) map[contentMapKey(row.kind, row.slug, null)] = row;

describe('deriveWithClosure', () => {
  for (const [slug, { character }] of Object.entries(PARTY)) {
    it(`${slug}: first paint reads nothing outside the closure`, () => {
      const doc = structuredClone(character);
      // A custom inventory line: the item-choice controls look it up by its
      // own kind, so it must ship as a known-empty group.
      doc.inventory.push({
        contentKind: 'custom',
        contentSlug: 'lucky-rock',
        name: 'Lucky rock',
        equipped: false,
        attuned: false
      } as (typeof doc.inventory)[number]);
      const { derived, closure } = deriveWithClosure(doc, lookupFromMap(map), map);
      const missing: string[] = [];
      const lk = closureLookup(closure.contentMap, new Set(closure.contentGroups), (g) =>
        missing.push(g)
      );
      const d = serializeDerived(derived) as never;
      headerInfo(doc, lk);
      inventoryRows(doc, lk);
      featuresAndTraits(doc, d, lk);
      spellTable(doc, d, lk);
      weaponAttackRows(d, lk);
      for (const c of COMMON_CONDITIONS) lk({ kind: 'condition', slug: c });
      for (const s of doc.inventory) lk({ kind: s.contentKind, slug: s.contentSlug });
      expect(missing).toEqual([]);
      expect(closure.contentGroups).toContain('custom/lucky-rock');
    });
  }
});
