// Where the saved records files live and what they are called. Used by
// scripts/make-records-fixture.mjs, scripts/check-saved-records.mjs and the
// tests.

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The folder of saved records files, relative to the repository. */
export const RECORDS_FOLDER = join('src', 'test', 'fixtures', 'records');

/** The highest migration number in migrations/. */
export function newestMigration(root) {
  const folder = join(root, 'migrations');
  const versions = (existsSync(folder) ? readdirSync(folder) : [])
    .map((name) => /^(\d{4})_[a-z0-9_]+\.sql$/.exec(name))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  if (versions.length === 0) throw new Error('There are no migrations in migrations/.');
  return Math.max(...versions);
}

/** The two file names for a schema level: records-0010.db and records-0010.json for 10. */
export function recordsFileNames(level) {
  const stem = `records-${String(level).padStart(4, '0')}`;
  return { db: `${stem}.db`, json: `${stem}.json` };
}

/** The saved file's names that are missing for `level`, relative to the repository; empty when both are there. */
export function missingRecordsFiles(root, level) {
  const names = recordsFileNames(level);
  return [names.db, names.json].map((name) => join(RECORDS_FOLDER, name)).filter((path) => !existsSync(join(root, path)));
}
