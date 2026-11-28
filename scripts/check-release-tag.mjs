// The release workflow's first check: does the tag that was pushed match the
// version in the files, and is there a changelog entry for it?
//
//   node scripts/check-release-tag.mjs v0.3.0
//
// On success it prints the version and, when run by GitHub Actions, writes
// `version` and `prerelease` to the step's outputs. On failure it explains
// what to fix and exits with 1, so no installer is built from a mismatched tag.

import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findEntry, parseChangelog } from './lib/changelog.mjs';
import { currentVersion, isTestVersion, isValidVersion } from './lib/versions.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

/** Returns `{ version, prerelease }` or throws an error saying what to fix. */
export function checkReleaseTag(tag, root) {
  if (typeof tag !== 'string' || !tag.startsWith('v')) {
    throw new Error(`The tag "${tag ?? ''}" must start with "v", for example v0.3.0 or v0.3.0-test.1.`);
  }
  const version = tag.slice(1);
  if (!isValidVersion(version)) {
    throw new Error(`The tag "${tag}" is not a version. Use v0.3.0, or v0.3.0-test.1 for a test version.`);
  }
  const inFiles = currentVersion(root); // throws if the files disagree
  if (inFiles !== version) {
    throw new Error(
      `The tag is ${tag} but the files say version ${inFiles}. Run "node scripts/set-version.mjs ${version}", commit, and tag again.`,
    );
  }
  const prerelease = isTestVersion(version);
  const entry = findEntry(parseChangelog(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')), version);
  if (!entry) {
    throw new Error(`CHANGELOG.md has no section for ${version}${prerelease ? ` (a test version uses the section of ${version.replace(/-test\.\d+$/, '')})` : ''}. Add "## ${version.replace(/-test\.\d+$/, '')} (date)" and commit it before tagging.`);
  }
  return { version, prerelease };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  // `--root <folder>` is for trying the script on a copy.
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? defaultRoot : resolve(args[rootAt + 1] ?? '');
  if (rootAt !== -1) args.splice(rootAt, 2);
  try {
    const { version, prerelease } = checkReleaseTag(args[0], root);
    console.log(`Tag matches version ${version}${prerelease ? ' (test version: will be a pre-release)' : ''}.`);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nprerelease=${prerelease}\n`);
    }
  } catch (error) {
    console.error(`::error::${error.message.split('\n')[0]}`);
    console.error(error.message);
    process.exit(1);
  }
}
