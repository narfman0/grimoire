// Derive characters from a database and write a flat JSON summary per
// character (src/lib/server/derive-dump/shape.ts) — the numbers a D&D
// Beyond sheet shows, for checking a sync or a rules change.
//
//   pnpm derive:dump --db <sqlite> [--ids a,b] [--docs extra.json] --out file.json [--no-seed]
//
// --db may be a copy of prod: it is never opened. The file is copied to a
// temp dir (its -wal/-shm are ignored), the copy is migrated and the
// checkout's SRD pack seeded into it (what a deploy's boot does; --no-seed
// skips that), everything reads the copy, and the copy is deleted.
//
// The server modules are TypeScript with `$lib` imports, so they load
// through Vite's SSR loader; `svelte-kit sync` (run by the pnpm script)
// provides the tsconfig Vite reads.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE =
  'usage: pnpm derive:dump --db <sqlite> [--ids a,b] [--docs extra.json] --out file.json [--no-seed]';

const { values } = parseArgs({
  options: {
    db: { type: 'string' },
    ids: { type: 'string' },
    docs: { type: 'string' },
    out: { type: 'string' },
    'no-seed': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false }
  }
});
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!values.db || !values.out) {
  console.error(USAGE);
  process.exit(2);
}
const source = resolve(values.db);
if (!existsSync(source)) {
  console.error(`no such database: ${source}`);
  process.exit(2);
}
const ids = values.ids
  ? values.ids
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  : undefined;
const docs = values.docs ? JSON.parse(readFileSync(resolve(values.docs), 'utf8')) : undefined;
if (docs !== undefined && !Array.isArray(docs)) {
  console.error('--docs must hold a JSON array of { document, ownerUserId?, ownerUsername?, campaignCode?, campaignId? }');
  process.exit(2);
}
const outPath = resolve(values.out);

const work = mkdtempSync(join(tmpdir(), 'derive-dump-'));
const copy = join(work, 'db.sqlite');
let server;
let exitCode = 0;
try {
  if (existsSync(`${source}-wal`)) {
    console.error(`note: ${source}-wal is ignored; changes not yet checkpointed into the main file are not in the dump`);
  }
  copyFileSync(source, copy);

  const migrated = spawnSync(process.execPath, ['scripts/migrate.mjs'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: copy },
    stdio: ['ignore', 2, 2]
  });
  if (migrated.status !== 0) throw new Error('migrating the copy failed');

  process.env.DATABASE_URL = copy;
  process.env.LOG_LEVEL ??= 'warn';
  const { createServer } = await import('vite');
  server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { $lib: join(ROOT, 'src/lib') } }
  });

  if (!values['no-seed']) {
    const { seedSrdIfMissing } = await server.ssrLoadModule('/src/lib/server/content/loader.ts');
    await seedSrdIfMissing();
  }
  const { dumpCharacters } = await server.ssrLoadModule('/src/lib/server/derive-dump/run.ts');
  const out = await dumpCharacters({ ids, docs });
  writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n');
  const failed = Object.values(out).filter((e) => 'error' in e).length;
  console.error(`wrote ${Object.keys(out).length} characters to ${outPath}${failed ? ` (${failed} with errors)` : ''}`);

  const { closeDb } = await server.ssrLoadModule('/src/lib/server/db/index.ts');
  closeDb();
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  await server?.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(exitCode);
