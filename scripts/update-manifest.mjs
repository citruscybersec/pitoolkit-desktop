// Writes latest.json, the small file the installed app reads to learn the
// newest version (see "plugins.updater" in src-tauri/tauri.conf.json and
// https://v2.tauri.app/plugin/updater/, "Static JSON File"):
//
//   node scripts/update-manifest.mjs --version 0.3.0 --notes release-notes.md \
//     --installer src-tauri/target/release/bundle/nsis/PIToolkit_0.3.0_x64-setup.exe \
//     --repo citruscybersec/pitoolkit-desktop --tag v0.3.0 --out latest.json
//
// The signature is the text of the installer's .sig file, which the build
// writes beside it. The download address is the installer's address in the
// release for this tag.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

import { isValidVersion } from './lib/versions.mjs';

/** The update platform this app is built for. */
export const PLATFORM = 'windows-x86_64';

/** The address GitHub serves a release's file from. */
export function releaseFileUrl(repo, tag, fileName) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? '')) throw new Error(`"${repo ?? ''}" is not a repository name like owner/name.`);
  if (!/^v\S+$/.test(tag ?? '')) throw new Error(`"${tag ?? ''}" is not a release tag like v0.3.0.`);
  if (!fileName) throw new Error('There is no installer file name.');
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
}

/**
 * The contents of latest.json. Throws a plain message if a part is missing
 * or wrong, so a broken file is never published.
 */
export function buildUpdateManifest({ version, notes, pubDate, signature, url }) {
  if (!isValidVersion(version)) throw new Error(`"${version ?? ''}" is not a version.`);
  if (typeof notes !== 'string' || notes.trim() === '') throw new Error(`There are no release notes for ${version}.`);
  if (!(pubDate instanceof Date) || Number.isNaN(pubDate.getTime())) throw new Error('The publication date is not a date.');
  const sig = typeof signature === 'string' ? signature.trim() : '';
  if (sig === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(sig)) {
    throw new Error('The installer\'s signature (.sig file) is empty or not the text the build writes.');
  }
  if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error(`The download address "${url ?? ''}" must start with https://.`);
  return {
    version,
    notes: notes.trim(),
    pub_date: pubDate.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    platforms: {
      [PLATFORM]: { signature: sig, url },
    },
  };
}

function option(args, name) {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? undefined : args[at + 1];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const [version, notesFile, installer, repo, tag, out] = ['version', 'notes', 'installer', 'repo', 'tag', 'out'].map((name) => option(args, name));
  if (!version || !notesFile || !installer || !repo || !tag || !out) {
    console.error('Usage: node scripts/update-manifest.mjs --version <v> --notes <file> --installer <setup.exe> --repo <owner/name> --tag <tag> --out <latest.json>');
    process.exit(2);
  }
  try {
    const sigFile = `${installer}.sig`;
    if (!existsSync(sigFile)) {
      throw new Error(`There is no signature file beside the installer ("${basename(sigFile)}"). The build makes it only when "bundle.createUpdaterArtifacts" is on and the signing key is set.`);
    }
    const manifest = buildUpdateManifest({
      version,
      notes: readFileSync(notesFile, 'utf8'),
      pubDate: new Date(),
      signature: readFileSync(sigFile, 'utf8'),
      url: releaseFileUrl(repo, tag, basename(installer)),
    });
    writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Wrote ${out} for ${version}.`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
