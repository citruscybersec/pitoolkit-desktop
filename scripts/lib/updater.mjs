// The in-app updater's settings in src-tauri/tauri.conf.json, and the checks
// the release workflow makes on them. Used by scripts/check-release-signing.mjs,
// by vite.config.ts (so the screens know whether this build can install an
// update) and by the tests.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every placeholder key starts with this, so it can never be mistaken for a real one. */
export const PLACEHOLDER_PREFIX = 'PLACEHOLDER-NOT-A-KEY';

/** The one place the app looks for updates: the public repository's newest full release. */
export const UPDATE_ENDPOINT = 'https://github.com/citruscybersec/pitoolkit-desktop/releases/latest/download/latest.json';

/** `plugins.updater` from tauri.conf.json, or `null` when it is missing. */
export function readUpdaterConfig(root) {
  const config = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  return config?.plugins?.updater ?? null;
}

/** True when `pubkey` is the placeholder, or anything that is not a key. */
export function isPlaceholderKey(pubkey) {
  return keyProblem(pubkey) !== null;
}

/**
 * Why `pubkey` cannot be the owner's updater public key, or `null` when it
 * looks like one. A real key is what `tauri signer generate` writes to the
 * `.pub` file: base64 of two lines, "untrusted comment: …" and the minisign
 * key itself (base64 of 42 bytes, starting "RW").
 */
export function keyProblem(pubkey) {
  if (typeof pubkey !== 'string' || pubkey.trim() === '') return 'there is no public key';
  if (pubkey.includes(PLACEHOLDER_PREFIX)) return 'the public key is still the placeholder';
  const text = pubkey.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return 'the public key is not the text of the .pub file (it should be one line of letters and digits)';
  const lines = Buffer.from(text, 'base64').toString('utf8').split(/\r?\n/).filter((line) => line !== '');
  if (lines.length !== 2 || !lines[0].startsWith('untrusted comment:')) {
    return 'the public key is not the text of the .pub file made by "tauri signer generate"';
  }
  const key = Buffer.from(lines[1], 'base64');
  if (key.length !== 42 || !lines[1].startsWith('RW')) return 'the public key does not hold a minisign key';
  return null;
}

/** What is wrong with the updater settings for a release, as a list of plain sentences. */
export function updaterConfigProblems(updater) {
  if (!updater) return ['src-tauri/tauri.conf.json has no "plugins.updater" section.'];
  const problems = [];
  const key = keyProblem(updater.pubkey);
  if (key) {
    problems.push(
      `In src-tauri/tauri.conf.json, ${key}. Make the key once and put its public half in "plugins.updater.pubkey" (docs/RELEASING.md, "In-app updates: one-time set-up").`,
    );
  }
  const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
  if (endpoints.length !== 1 || endpoints[0] !== UPDATE_ENDPOINT) {
    problems.push(`"plugins.updater.endpoints" in src-tauri/tauri.conf.json must be exactly ["${UPDATE_ENDPOINT}"].`);
  }
  if (updater.windows?.installMode !== 'passive') {
    problems.push('"plugins.updater.windows.installMode" in src-tauri/tauri.conf.json must be "passive".');
  }
  return problems;
}

/** The repository secrets the release build signs the update with. */
export const SIGNING_SECRETS = ['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD'];

/** The names of the signing secrets that are missing or empty in `env`. */
export function missingSecrets(env) {
  return SIGNING_SECRETS.filter((name) => typeof env[name] !== 'string' || env[name].trim() === '');
}
