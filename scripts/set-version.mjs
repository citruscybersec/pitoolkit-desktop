// Sets the version in every file that holds it:
//
//   node scripts/set-version.mjs 0.3.0
//   node scripts/set-version.mjs 0.3.0-test.1
//
// Refuses anything that is not MAJOR.MINOR.PATCH with an optional -test.N.
// Nothing is written unless every file can be updated.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findEntry, parseChangelog } from './lib/changelog.mjs';
import { isValidVersion, writeVersion } from './lib/versions.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

/**
 * Sets the version under `root` and returns lines to show the person running
 * it. Throws a plain-English error when it cannot.
 */
export function setVersion(root, version) {
  if (!isValidVersion(version)) {
    throw new Error(
      `"${version ?? ''}" is not a version. Use MAJOR.MINOR.PATCH, such as 0.3.0, or add -test.N for a test version, such as 0.3.0-test.1.`,
    );
  }
  writeVersion(root, version);
  const messages = [`Version is now ${version} in package.json, package-lock.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml and src-tauri/Cargo.lock.`];
  const changelog = join(root, 'CHANGELOG.md');
  let hasEntry = false;
  if (existsSync(changelog)) {
    try {
      hasEntry = findEntry(parseChangelog(readFileSync(changelog, 'utf8')), version) !== null;
    } catch (error) {
      messages.push(`Warning: ${error.message}`);
    }
  }
  if (!hasEntry) {
    messages.push(`Next: add a "## ${version.replace(/-test\.\d+$/, '')} (date)" section to CHANGELOG.md. The release is refused without one.`);
  }
  return messages;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  // `--root <folder>` is for trying the script on a copy.
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? defaultRoot : resolve(args[rootAt + 1] ?? '');
  if (rootAt !== -1) args.splice(rootAt, 2);
  if (args.length !== 1) {
    console.error('Usage: node scripts/set-version.mjs <version>   (for example 0.3.0 or 0.3.0-test.1)');
    process.exit(2);
  }
  try {
    for (const line of setVersion(root, args[0])) console.log(line);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
