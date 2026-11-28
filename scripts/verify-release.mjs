// Checks a published release from the outside, the way an installed copy and
// a person downloading it will see it:
//
//   node scripts/verify-release.mjs v0.3.1
//   node scripts/verify-release.mjs v0.3.1 --files <folder>
//
// For the release with that tag, in the public repository:
//
// 1. it is published, and marked as a pre-release exactly when the tag is a
//    test version;
// 2. the four files are attached: the versioned setup file, its .sig,
//    latest.json and PIToolkit-setup.exe;
// 3. latest.json names the tag's version, and its download address is the
//    versioned setup file of this release;
// 4. the signature in latest.json is the content of the .sig file;
// 5. the two setup files are byte-for-byte the same (SHA-256);
// 6. the signature verifies against the public key in
//    src-tauri/tauri.conf.json, and was made for this version and file, as
//    the in-app updater checks it;
// 7. for a real release, GitHub's "latest" (which installed copies follow)
//    is this release.
//
// It prints one line per check and stops with exit code 1 at the first
// failure, saying what to do. It only reads: nothing is changed or deleted.
//
// It uses the GitHub API with GITHUB_TOKEN (or GH_TOKEN) when one is set,
// and without a token otherwise, which is enough for a public repository.
// `--files <folder>` takes the files' contents from a folder (for example
// one filled by `gh release download v0.3.1`) instead of downloading them;
// the list of files attached still comes from GitHub.
//
// Tauri's update signatures are minisign signatures, base64-wrapped: the .sig
// file is base64 of the four-line minisign text, and the public key in
// tauri.conf.json is base64 of the two-line .pub file. The algorithm "ED"
// signs the BLAKE2b-512 hash of the file with Ed25519; the older "Ed" signs
// the file itself, which the updater also accepts. A second Ed25519
// signature covers the first one and the trusted comment, where the Tauri
// CLI writes the file name and version. (Read from minisign-verify 0.3.0 and
// tauri-plugin-updater 2.14.1, the versions in src-tauri/Cargo.lock.)

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { readUpdaterConfig, UPDATE_ENDPOINT } from './lib/updater.mjs';
import { isTestVersion, isValidVersion } from './lib/versions.mjs';
import { PLATFORM, releaseFileUrl } from './update-manifest.mjs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

/** The fixed-name copy of the setup file, for download links. */
export const FIXED_SETUP_NAME = 'PIToolkit-setup.exe';

/** The repository the updater reads from, taken from its address. */
export const DEFAULT_REPO = /^https:\/\/github\.com\/([^/]+\/[^/]+)\//.exec(UPDATE_ENDPOINT)[1];

// ---------------------------------------------------------------------------
// Minisign, as the updater reads it

function decodeBase64(text, what) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (trimmed === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) throw new Error(`${what} is not base64 text.`);
  return Buffer.from(trimmed, 'base64');
}

/** The lines of a base64-wrapped minisign file, as Rust's `str::lines` gives them. */
function wrappedLines(text, what) {
  return decodeBase64(text, what).toString('utf8').split('\n').map((line) => line.replace(/\r$/, ''));
}

/** The public key from tauri.conf.json's `plugins.updater.pubkey`: its 8-byte key id and 32-byte Ed25519 key. */
export function parsePublicKey(pubkey) {
  const lines = wrappedLines(pubkey, 'The public key');
  if (lines.length < 2 || !lines[0].startsWith('untrusted comment:')) throw new Error('The public key is not the text of a minisign .pub file.');
  const bin = decodeBase64(lines[1], 'The public key\'s second line');
  if (bin.length !== 42) throw new Error('The public key does not hold a minisign key.');
  if (bin[0] !== 0x45 || (bin[1] !== 0x64 && bin[1] !== 0x44)) throw new Error('The public key is not an Ed25519 minisign key.');
  return { keyId: bin.subarray(2, 10), key: bin.subarray(10, 42) };
}

/** A .sig file's text (or latest.json's `signature`): the parts minisign checks. */
export function parseSignature(signature) {
  const lines = wrappedLines(signature, 'The signature');
  if (lines.length < 4) throw new Error('The signature does not have the four lines of a minisign signature.');
  const bin = decodeBase64(lines[1], 'The signature\'s second line');
  if (bin.length !== 74) throw new Error('The signature\'s second line is not a minisign signature.');
  const global = decodeBase64(lines[3], 'The signature\'s fourth line');
  if (global.length !== 64) throw new Error('The signature\'s fourth line is not a minisign signature.');
  if (!lines[2].startsWith('trusted comment: ')) throw new Error('The signature\'s third line is not a trusted comment.');
  let prehashed;
  if (bin[0] === 0x45 && bin[1] === 0x44) prehashed = true;
  else if (bin[0] === 0x45 && bin[1] === 0x64) prehashed = false;
  else throw new Error('The signature uses an algorithm the updater does not accept.');
  return {
    prehashed,
    keyId: bin.subarray(2, 10),
    signature: bin.subarray(10, 74),
    trustedComment: lines[2].slice('trusted comment: '.length),
    globalSignature: global,
  };
}

/** The tab-separated `key:value` fields the Tauri CLI writes in the trusted comment. */
export function trustedFields(trustedComment) {
  const fields = {};
  for (const part of trustedComment.split('\t')) {
    const at = part.indexOf(':');
    if (at > 0) fields[part.slice(0, at)] = part.slice(at + 1);
  }
  return fields;
}

function ed25519Key(raw) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw).toString('base64url') }, format: 'jwk' });
}

/**
 * Checks `data` against a base64-wrapped minisign `signature` and `pubkey`,
 * as the updater does. Returns the trusted comment's fields; throws a plain
 * message if anything does not match.
 */
export function verifyMinisign(data, signature, pubkey) {
  const key = parsePublicKey(pubkey);
  const sig = parseSignature(signature);
  if (!key.keyId.equals(sig.keyId)) {
    throw new Error('The signature was made with a different key from the public key in src-tauri/tauri.conf.json.');
  }
  const publicKey = ed25519Key(key.key);
  const signed = sig.prehashed ? createHash('blake2b512').update(data).digest() : data;
  if (!verify(null, signed, publicKey, sig.signature)) {
    throw new Error('The setup file does not match its signature: it is not the file that was signed.');
  }
  const global = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment, 'utf8')]);
  if (!verify(null, global, publicKey, sig.globalSignature)) {
    throw new Error('The signature\'s trusted comment (its file name and version) was changed after signing.');
  }
  return trustedFields(sig.trustedComment);
}

// ---------------------------------------------------------------------------
// The checks

/** Thrown by a check that failed: `message` says what is wrong, `todo` what to do. */
export class CheckFailed extends Error {
  constructor(message, todo) {
    super(message);
    this.name = 'CheckFailed';
    this.todo = todo;
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const RERUN = 'Run the release workflow again for this tag (Actions, the failed run, "Re-run all jobs"): it attaches the files again, replacing those there.';
const WITHDRAW = 'Do not hand this version over. Delete the release and its tag on GitHub so no installed copy is offered it, then release again (docs/RELEASING.md, "If a release goes wrong").';

/**
 * Runs every check on the release for `tag`, calling `report(line)` for each
 * one that passes. Throws `CheckFailed` at the first that fails.
 *
 * `github` reads from GitHub: `release(tag)` and `latest()` give the API's
 * release objects (null when there is none), and `download(asset)` the
 * bytes of one of its assets. With `github.local`, the bytes are local
 * copies, so GitHub's own SHA-256 of each file is not compared.
 */
export async function verifyRelease({ tag, repo, pubkey, github, report = () => {} }) {
  const version = typeof tag === 'string' && tag.startsWith('v') ? tag.slice(1) : '';
  if (!isValidVersion(version)) throw new CheckFailed(`"${tag ?? ''}" is not a release tag.`, 'Give the tag as it was pushed, for example v0.3.1.');
  const testVersion = isTestVersion(version);

  const release = await github.release(tag);
  if (!release) throw new CheckFailed(`There is no release for ${tag} in ${repo}.`, 'Check the tag, and that the release workflow for it finished.');
  if (release.draft) throw new CheckFailed(`The release for ${tag} is still a draft.`, 'Publish it on the Releases page, then run this check again.');
  if (Boolean(release.prerelease) !== testVersion) {
    throw new CheckFailed(
      testVersion ? `${tag} is a test version but its release is not marked as a pre-release.` : `${tag} is a real release but is marked as a pre-release, so installed copies are not offered it.`,
      `On the Releases page, edit the release and ${testVersion ? 'tick' : 'untick'} "Set as a pre-release".`,
    );
  }
  report(`The release for ${tag} is published${testVersion ? ' as a pre-release' : ''}.`);

  const assets = release.assets ?? [];
  const versioned = assets.filter((a) => a.name.includes(`_${version}_`) && a.name.endsWith('-setup.exe'));
  if (versioned.length > 1) throw new CheckFailed(`The release has ${versioned.length} setup files for ${version}: ${versioned.map((a) => `"${a.name}"`).join(', ')}.`, 'Delete the extra ones on the Releases page.');
  const setupName = versioned[0]?.name;
  const byName = new Map(assets.map((a) => [a.name, a]));
  const wanted = [setupName ?? `the setup file for ${version}`, setupName ? `${setupName}.sig` : 'its .sig', 'latest.json', FIXED_SETUP_NAME];
  const missing = wanted.filter((name) => !byName.has(name));
  if (missing.length > 0) throw new CheckFailed(`The release is missing ${missing.map((n) => `"${n}"`).join(', ')}.`, RERUN);
  report(`The four files are attached: ${wanted.join(', ')}.`);

  const fetchText = async (name) => Buffer.from(await github.download(byName.get(name))).toString('utf8');
  let manifest;
  try {
    manifest = JSON.parse(await fetchText('latest.json'));
  } catch (error) {
    if (error instanceof CheckFailed) throw error;
    throw new CheckFailed(`latest.json is not readable JSON (${error.message}).`, RERUN);
  }
  if (manifest?.version !== version) {
    throw new CheckFailed(`latest.json names version "${manifest?.version ?? ''}", not ${version}.`, RERUN);
  }
  const entry = manifest.platforms?.[PLATFORM];
  const expectedUrl = releaseFileUrl(repo, tag, setupName);
  if (entry?.url !== expectedUrl) {
    throw new CheckFailed(`latest.json's download address is "${entry?.url ?? ''}", not this release's "${setupName}" (${expectedUrl}).`, RERUN);
  }
  report(`latest.json names ${version} and points at ${setupName} in this release.`);

  const sigText = (await fetchText(`${setupName}.sig`)).trim();
  if (typeof entry.signature !== 'string' || entry.signature.trim() !== sigText) {
    throw new CheckFailed(`The signature in latest.json is not the content of "${setupName}.sig".`, RERUN);
  }
  report(`The signature in latest.json is the content of ${setupName}.sig.`);

  const setup = Buffer.from(await github.download(byName.get(setupName)));
  const fixed = Buffer.from(await github.download(byName.get(FIXED_SETUP_NAME)));
  // Files given with --files are checked as they are: GitHub's record is
  // of the files it holds.
  for (const [name, bytes] of github.local ? [] : [[setupName, setup], [FIXED_SETUP_NAME, fixed]]) {
    const recorded = byName.get(name).digest;
    if (typeof recorded === 'string' && recorded.startsWith('sha256:') && recorded.slice(7) !== sha256(bytes)) {
      throw new CheckFailed(`The copy of "${name}" downloaded here does not match the SHA-256 GitHub records for it.`, 'Run this check again; if it fails again, something on the way is changing the download.');
    }
  }
  const setupHash = sha256(setup);
  if (setupHash !== sha256(fixed)) {
    throw new CheckFailed(`"${FIXED_SETUP_NAME}" is not the same file as "${setupName}" (SHA-256 ${sha256(fixed)} and ${setupHash}).`, RERUN);
  }
  report(`${FIXED_SETUP_NAME} and ${setupName} are the same file (SHA-256 ${setupHash}).`);

  let fields;
  try {
    fields = verifyMinisign(setup, sigText, pubkey);
  } catch (error) {
    throw new CheckFailed(error.message, WITHDRAW);
  }
  if (fields.version === undefined) {
    throw new CheckFailed('The signature does not say which version it was made for, and the updater requires that ("requireSignedVersion").', WITHDRAW);
  }
  if (fields.version.replace(/^v/, '') !== version) {
    throw new CheckFailed(`The signature was made for version "${fields.version}", not ${version}, so the updater refuses it.`, WITHDRAW);
  }
  if (fields.file !== undefined && fields.file !== setupName) {
    throw new CheckFailed(`The signature was made for the file "${fields.file}", not "${setupName}".`, WITHDRAW);
  }
  report(`The signature verifies with the public key in tauri.conf.json, for ${fields.file ?? setupName} version ${fields.version}.`);

  if (!testVersion) {
    const latest = await github.latest();
    if (latest?.tag_name !== tag) {
      throw new CheckFailed(
        `GitHub's latest release is "${latest?.tag_name ?? 'none'}", not ${tag}, so installed copies are not offered ${version}.`,
        'If no newer version was released, open the release on GitHub, choose Edit, tick "Set as the latest release" and save.',
      );
    }
    report(`GitHub's latest release is ${tag}, so installed copies are offered it.`);
  }
}

// ---------------------------------------------------------------------------
// Reading from GitHub

/** Reads releases from the GitHub API, with `token` when there is one. */
export function githubReader(repo, { token, fetchImpl = fetch, filesFolder } = {}) {
  const api = `https://api.github.com/repos/${repo}`;
  const headers = (accept) => ({
    accept,
    'user-agent': 'pitoolkit-release-check',
    'x-github-api-version': '2022-11-28',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });
  const getJson = async (path) => {
    const response = await fetchImpl(`${api}${path}`, { headers: headers('application/vnd.github+json') });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new CheckFailed(
        `GitHub answered ${response.status} for ${path}.`,
        response.status === 403 || response.status === 429 ? 'GitHub limits requests without a token: wait an hour, or set GITHUB_TOKEN.' : 'Check the connection to GitHub and run this check again.',
      );
    }
    return response.json();
  };
  return {
    local: Boolean(filesFolder),
    release: (tag) => getJson(`/releases/tags/${encodeURIComponent(tag)}`),
    latest: () => getJson('/releases/latest'),
    async download(asset) {
      if (filesFolder) {
        try {
          return readFileSync(join(filesFolder, asset.name));
        } catch {
          throw new CheckFailed(`"${asset.name}" is not in the folder "${filesFolder}".`, 'Put all four files there (gh release download <tag>), or leave out --files.');
        }
      }
      // The API address works for a private repository too. GitHub answers
      // with a redirect to the file; fetch drops the token on the way there.
      const response = await fetchImpl(asset.url, { headers: headers('application/octet-stream') });
      if (!response.ok) throw new CheckFailed(`"${asset.name}" could not be downloaded (GitHub answered ${response.status}).`, 'Check the connection to GitHub and run this check again.');
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

function option(args, name) {
  const at = args.indexOf(`--${name}`);
  if (at === -1) return undefined;
  const [, value] = args.splice(at, 2);
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const repo = option(args, 'repo') ?? process.env.GITHUB_REPOSITORY ?? DEFAULT_REPO;
  const filesFolder = option(args, 'files');
  const root = resolve(option(args, 'root') ?? defaultRoot);
  const [tag] = args;
  if (!tag) {
    console.error('Usage: node scripts/verify-release.mjs <tag> [--repo owner/name] [--files <folder>]');
    process.exit(2);
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || undefined;
  console.log(`Checking the release ${tag} of ${repo}${token ? '' : ' (no token)'}${filesFolder ? `, with the files in "${filesFolder}"` : ''}:`);
  try {
    const pubkey = readUpdaterConfig(root)?.pubkey;
    await verifyRelease({
      tag,
      repo,
      pubkey,
      github: githubReader(repo, { token, filesFolder: filesFolder && resolve(filesFolder) }),
      report: (line) => console.log(`  ok    ${line}`),
    });
    console.log('Every check passed.');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`  FAIL  ${message}`);
    if (error instanceof CheckFailed) console.log(`        What to do: ${error.todo}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error::${message}${error instanceof CheckFailed ? ` ${error.todo}` : ''}`);
    process.exit(1);
  }
}
