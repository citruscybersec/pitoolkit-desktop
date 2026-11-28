// Writes one version's section of CHANGELOG.md to a file, for use as the
// release notes:
//
//   node scripts/release-notes.mjs 0.3.0 release-notes.md

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findEntry, parseChangelog } from './lib/changelog.mjs';
import { isValidVersion } from './lib/versions.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

/** The release notes text for `version`, or an error if there is no such section. */
export function releaseNotes(root, version) {
  if (!isValidVersion(version)) throw new Error(`"${version ?? ''}" is not a version.`);
  const entry = findEntry(parseChangelog(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')), version);
  if (!entry) throw new Error(`CHANGELOG.md has no section for ${version}.`);
  return `${entry.markdown}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  // `--root <folder>` is for trying the script on a copy.
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? defaultRoot : resolve(args[rootAt + 1] ?? '');
  if (rootAt !== -1) args.splice(rootAt, 2);
  const [version, outFile] = args;
  if (!version || !outFile) {
    console.error('Usage: node scripts/release-notes.mjs <version> <output file>');
    process.exit(2);
  }
  try {
    writeFileSync(outFile, releaseNotes(root, version));
    console.log(`Wrote the notes for ${version} to ${outFile}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
