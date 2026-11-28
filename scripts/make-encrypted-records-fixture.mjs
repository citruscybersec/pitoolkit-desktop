// Saves a records file encrypted by this build, which every later version
// must still open (crates/dbfiles/tests/saved_records.rs):
//
//   npm run fixture:encrypted-records
//
// Writes crates/dbfiles/tests/fixtures/encrypted-records-NNNN.db from the
// newest plain saved records file (src/test/fixtures/records/records-NNNN.db,
// made by `npm run fixture:records`), encrypted the way turning encryption
// on encrypts the PI's records: SQLCipher 4 with its stock settings, through
// sqlcipher_export. The key is a made-up public one, written in that test
// file, and the records are the plain file's fictional ones. The work is done
// by an ignored test in the dbfiles crate, so the file is written by the
// SQLCipher and OpenSSL the app itself is built with. Commit the file. It is
// never replaced: it must stay exactly as the build that wrote it left it.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { newestMigration, RECORDS_FOLDER, recordsFileNames } from './lib/records.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const level = newestMigration(root);
const plain = join(root, RECORDS_FOLDER, recordsFileNames(level).db);
const target = join(root, 'crates', 'dbfiles', 'tests', 'fixtures', `encrypted-records-${String(level).padStart(4, '0')}.db`);

if (!existsSync(plain)) {
  console.error(`There is no plain saved records file for schema level ${level}. Run npm run fixture:records first. Nothing was written.`);
  process.exit(1);
}
if (existsSync(target)) {
  console.error(`${target} already exists, and a saved records file is never replaced. Nothing was written.`);
  process.exit(1);
}
const run = spawnSync(
  'cargo',
  ['test', '--manifest-path', join(root, 'crates', 'dbfiles', 'Cargo.toml'), '--test', 'saved_records', '--', '--ignored', '--exact', 'write_encrypted_records_fixture'],
  { stdio: 'inherit' },
);
if (run.status !== 0 || !existsSync(target)) {
  console.error('The encrypted records file could not be written; see the messages above.');
  process.exit(1);
}
console.log(`Wrote ${target}. Commit it. It must never be changed afterwards.`);
