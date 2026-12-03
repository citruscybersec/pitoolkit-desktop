// Saves a records file encrypted by this build, which every later version
// must still open (crates/dbfiles/tests/saved_records.rs):
//
//   npm run fixture:encrypted-records
//
// Writes crates/dbfiles/tests/fixtures/encrypted-records-NNNN-sqlcipher-X.Y.Z.db
// (X.Y.Z is the SQLCipher release the app is built with) from the
// newest plain saved records file (src/test/fixtures/records/records-NNNN.db,
// made by `npm run fixture:records`), encrypted the way turning encryption
// on encrypts the PI's records: SQLCipher 4 with its stock settings, through
// sqlcipher_export. The key is a made-up public one, written in that test
// file, and the records are the plain file's fictional ones. The work is done
// by an ignored test in the dbfiles crate, so the file is written by the
// SQLCipher and OpenSSL the app itself is built with. Commit the file. It is
// never replaced: it must stay exactly as the build that wrote it left it.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { newestMigration, RECORDS_FOLDER, recordsFileNames } from './lib/records.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const level = newestMigration(root);
const plain = join(root, RECORDS_FOLDER, recordsFileNames(level).db);
const folder = join(root, 'crates', 'dbfiles', 'tests', 'fixtures');
const before = new Set(readdirSync(folder));

if (!existsSync(plain)) {
  console.error(`There is no plain saved records file for schema level ${level}. Run npm run fixture:records first. Nothing was written.`);
  process.exit(1);
}
const run = spawnSync(
  'cargo',
  ['test', '--manifest-path', join(root, 'crates', 'dbfiles', 'Cargo.toml'), '--test', 'saved_records', '--', '--ignored', '--exact', 'write_encrypted_records_fixture'],
  { stdio: 'inherit' },
);
const written = readdirSync(folder).filter((name) => !before.has(name));
if (run.status !== 0 || written.length !== 1) {
  console.error('The encrypted records file could not be written (one for this SQLCipher release may already exist, and is never replaced); see the messages above.');
  process.exit(1);
}
console.log(`Wrote ${join(folder, written[0])}. Commit it. It must never be changed afterwards.`);
