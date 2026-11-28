// The release workflow's check, before the long build, that a saved records
// file exists for the schema this release ships (src/test/fixtures/records/).
// The upgrade test opens every saved file with the newer code, so a release
// that adds a migration and saves no file leaves the next version's upgrade
// from it untested.
//
//   node scripts/check-saved-records.mjs
//
// Explains what to do and exits with 1 if the file is missing.

import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { missingRecordsFiles, newestMigration } from './lib/records.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

/** What is wrong, as one plain message, or `null` when the saved file is there. */
export function savedRecordsProblem(root) {
  const level = newestMigration(root);
  const missing = missingRecordsFiles(root, level);
  if (missing.length === 0) return null;
  return `There is no saved records file for schema level ${level} (missing: ${missing.join(', ')}). Run "npm run fixture:records", commit the two files it writes, and tag again (docs/RELEASING.md, "Before a release that added a migration").`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  // `--root <folder>` is for trying the script on a copy.
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? defaultRoot : resolve(args[rootAt + 1] ?? '');
  const problem = savedRecordsProblem(root);
  if (problem) {
    console.error(`::error::${problem}`);
    process.exit(1);
  }
  console.log(`A saved records file for schema level ${newestMigration(root)} is in place.`);
}
