// The release workflow's check, before the long build, that the update files
// can be signed: the owner's public key is in tauri.conf.json (not the
// placeholder), the updater looks in the right place, and the two signing
// secrets are set.
//
//   node scripts/check-release-signing.mjs
//
// Explains what to fix and exits with 1 if anything is missing.

import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { missingSecrets, readUpdaterConfig, updaterConfigProblems } from './lib/updater.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

/** Every problem found, as plain sentences; empty when the release can be signed. */
export function releaseSigningProblems(root, env) {
  const problems = updaterConfigProblems(readUpdaterConfig(root));
  const missing = missingSecrets(env);
  if (missing.length > 0) {
    problems.push(
      `The repository secret${missing.length > 1 ? 's' : ''} ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set. Add ${missing.length > 1 ? 'them' : 'it'} under Settings, Secrets and variables, Actions (docs/RELEASING.md, "In-app updates: one-time set-up").`,
    );
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  // `--root <folder>` is for trying the script on a copy.
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? defaultRoot : resolve(args[rootAt + 1] ?? '');
  const problems = releaseSigningProblems(root, process.env);
  if (problems.length > 0) {
    console.error('The update files cannot be signed, so nothing was built:');
    for (const problem of problems) {
      console.error(`::error::${problem}`);
    }
    process.exit(1);
  }
  console.log('The updater public key and the signing secrets are in place.');
}
