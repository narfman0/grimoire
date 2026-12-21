// The extras fixtures live in this public repo, so they carry no book prose
// (AGENTS.md: no WotC text in commits). derive() reads names, levels and
// mechanics, never `description`; 7373c2b mirrored the PHB-2024 Zealot
// subclass with its feature text verbatim, and older mirrors (Chronurgy,
// Gloom Stalker, Hexblade, Aarakocra, non-SRD spells) did the same. Short
// authored summaries on triggers / activities / choices are ours and stay.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'extras');

describe('fixtures/extras carry no book prose', () => {
  it('has no row, subclass-feature or species-trait descriptions', () => {
    const found: string[] = [];
    for (const f of readdirSync(DIR).filter((n) => n.endsWith('.json'))) {
      const parsed = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as unknown;
      const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
        slug?: string;
        data?: Record<string, unknown>;
      }>;
      for (const r of rows) {
        const data = r.data ?? {};
        if (typeof data.description === 'string') found.push(`${f} ${r.slug}: data.description`);
        for (const key of ['subclassFeatures', 'traits']) {
          const list = Array.isArray(data[key]) ? (data[key] as Array<Record<string, unknown>>) : [];
          list.forEach((e, i) => {
            if (e && typeof e.description === 'string') found.push(`${f} ${r.slug}: ${key}[${i}].description`);
          });
        }
      }
    }
    expect(found).toEqual([]);
  });
});
