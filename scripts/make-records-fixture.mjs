// Saves a records file at the current schema level, for the upgrade test
// (src/lib/saved-records.test.ts):
//
//   npm run fixture:records
//
// Writes src/test/fixtures/records/records-NNNN.db, where NNNN is the newest
// migration, and records-NNNN.json beside it saying what it holds. The file
// is made as the installed app makes it: the desktop shell's migrations,
// recorded in _sqlx_migrations as the SQL plugin records them, then the
// preview's demo data and a row or more in every other table
// (src/test/records.ts). Run it before a release that added a migration and
// commit both files (docs/RELEASING.md).
//
// It never replaces a saved file: each must stay exactly as the version
// that wrote it left it, or the test proves nothing.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { newestMigration, RECORDS_FOLDER, recordsFileNames } from './lib/records.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

async function main(root) {
  const level = newestMigration(root);
  const names = recordsFileNames(level);
  const folder = join(root, RECORDS_FOLDER);
  const dbPath = join(folder, names.db);
  const jsonPath = join(folder, names.json);
  for (const path of [dbPath, jsonPath]) {
    if (existsSync(path)) {
      throw new Error(
        `${relative(root, path)} already exists, and a saved records file is never replaced: it must stay exactly as the version that wrote it left it. Nothing was written. If there is a new migration, its number is not above ${level}; check migrations/.`,
      );
    }
  }

  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  // The records code is TypeScript that uses Vite's import.meta.glob, so it
  // is loaded through Vite, as the tests load it. Nothing is served.
  const { createServer } = await import('vite');
  const server = await createServer({
    root,
    mode: 'test',
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  let made;
  try {
    const records = await server.ssrLoadModule('/src/test/records.ts');
    made = await records.makeRecordsFile(version);
  } finally {
    await server.close();
  }
  const { bytes, summary } = made;
  if (summary.schemaVersion !== level) {
    throw new Error(
      `The desktop shell's migration list (src-tauri/src/lib.rs) ends at ${summary.schemaVersion}, but migrations/ goes up to ${level}. Add the new migration to lib.rs first. Nothing was written.`,
    );
  }

  mkdirSync(folder, { recursive: true });
  // `wx`: fail rather than replace, even if a file appeared meanwhile.
  writeFileSync(dbPath, bytes, { flag: 'wx' });
  writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
  const tables = Object.keys(summary.counts).length;
  const rows = Object.values(summary.counts).reduce((a, b) => a + b, 0);
  console.log(`Wrote ${relative(root, dbPath)} (${Math.round(bytes.length / 1024)} KB, schema level ${level}, ${tables} tables, ${rows} rows) and ${names.json}.`);
  console.log('Commit both files. They must never be changed afterwards.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  // `--root <folder>` is for trying the script on a copy.
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? defaultRoot : resolve(args[rootAt + 1] ?? '');
  main(root).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
