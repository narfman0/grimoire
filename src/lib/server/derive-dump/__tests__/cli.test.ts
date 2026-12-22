// Smoke test of `pnpm derive:dump` end to end: the script must read its
// --db without changing a byte of it (it may be a copy of prod) and leave
// no temp copy behind.

import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

const md5 = (file: string) => createHash('md5').update(readFileSync(file)).digest('hex');

describe('scripts/derive-dump.mjs', () => {
  it('dumps from a copy and leaves the source database untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'derive-dump-test-'));
    try {
      const source = join(dir, 'source.db');
      const migrated = spawnSync(process.execPath, ['scripts/migrate.mjs'], {
        env: { ...process.env, DATABASE_URL: source },
        encoding: 'utf8'
      });
      expect(migrated.status, migrated.stderr).toBe(0);

      const ownerId = crypto.randomUUID();
      const charId = crypto.randomUUID();
      const doc = {
        id: charId,
        name: 'Stored',
        classes: [{ slug: 'fighter', level: 2, hpRolledPerLevel: [10, 6] }],
        species: { kind: 'species', slug: 'human', version: 1, choices: {} },
        feats: [],
        abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        proficienciesChosen: {},
        inventory: [],
        spells: { known: [], prepared: [] },
        currentHp: 16,
        tempHp: 0,
        hitDiceSpent: {},
        conditions: [],
        modifierToggles: {}
      };
      const sqlite = new Database(source);
      sqlite
        .prepare('insert into users (id, username, password_hash, is_admin, created_at) values (?, ?, ?, 0, ?)')
        .run(ownerId, 'owner', 'x:y', Date.now());
      sqlite
        .prepare('insert into characters (id, owner_user_id, name, document, updated_at) values (?, ?, ?, ?, ?)')
        .run(charId, ownerId, 'Stored', JSON.stringify(doc), Date.now());
      sqlite.pragma('wal_checkpoint(TRUNCATE)');
      sqlite.close();

      const newId = crypto.randomUUID();
      const docs = join(dir, 'docs.json');
      writeFileSync(docs, JSON.stringify([{ document: { ...doc, id: newId, name: 'Newcomer' }, ownerUsername: 'owner' }]));
      const before = { sum: md5(source), files: readdirSync(dir).sort() };
      const scratch = join(dir, 'scratch');
      mkdirSync(scratch);
      const out = join(dir, 'out.json');

      // --no-seed: the source has no content, so derive runs without any —
      // enough to drive every step; the numbers are run.test.ts's job.
      const run = spawnSync(
        process.execPath,
        ['scripts/derive-dump.mjs', '--db', source, '--ids', charId, '--docs', docs, '--out', out, '--no-seed'],
        { env: { ...process.env, TMPDIR: scratch, LOG_LEVEL: 'silent' }, encoding: 'utf8' }
      );
      expect(run.status, run.stderr).toBe(0);

      const dump = JSON.parse(readFileSync(out, 'utf8'));
      expect(Object.keys(dump)).toEqual([charId, newId].sort());
      expect(dump[charId]).toMatchObject({ name: 'Stored', level: 2, classes: [{ slug: 'fighter', level: 2 }] });
      expect(dump[newId]).toMatchObject({ name: 'Newcomer', level: 2 });

      expect(md5(source)).toBe(before.sum);
      expect(readdirSync(dir).filter((f) => f !== 'out.json' && f !== 'scratch').sort()).toEqual(before.files);
      expect(readdirSync(scratch)).toEqual([]);

      const usage = spawnSync(process.execPath, ['scripts/derive-dump.mjs', '--out', out], { encoding: 'utf8' });
      expect(usage.status).toBe(2);
      expect(usage.stderr).toMatch(/usage: pnpm derive:dump/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
