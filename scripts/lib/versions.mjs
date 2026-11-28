// The one version number, and every file that holds a copy of it.
//
// Used by `scripts/set-version.mjs` (writes it), `scripts/check-release-tag.mjs`
// (the release workflow's check) and the tests. All paths are relative to a
// project root, so the tests can run against a copy in a temporary folder.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { VERSION_PATTERN, compareVersions, isTestVersion, isValidVersion } from './semver.mjs';

export { VERSION_PATTERN, compareVersions, isTestVersion, isValidVersion };

// Each place a version lives. `find` returns the character range of the
// version text inside the file, or null if the place is missing, so that a
// write changes those characters and nothing else in the file.
function jsonVersionAt(indent, within) {
  // The first `"version"` at exactly this indent, optionally after a marker line.
  const pattern = new RegExp(`^${' '.repeat(indent)}"version": "([^"]*)"`, 'm');
  return (text) => {
    let from = 0;
    if (within) {
      from = text.indexOf(within);
      if (from === -1) return null;
    }
    const match = pattern.exec(text.slice(from));
    if (!match) return null;
    const start = from + match.index + match[0].length - match[1].length - 1;
    return { start, end: start + match[1].length };
  };
}

function tomlPackageVersion(text) {
  const section = /^\[package\]\s*$/m.exec(text);
  if (!section) return null;
  const rest = text.slice(section.index + section[0].length);
  const next = /^\[/m.exec(rest);
  const body = next ? rest.slice(0, next.index) : rest;
  const match = /^version\s*=\s*"([^"]*)"/m.exec(body);
  if (!match) return null;
  const start = section.index + section[0].length + match.index + match[0].length - match[1].length - 1;
  return { start, end: start + match[1].length };
}

function lockPackageVersion(text) {
  const match = /^name = "pitoolkit-desktop"\r?\nversion = "([^"]*)"/m.exec(text);
  if (!match) return null;
  const start = match.index + match[0].length - match[1].length - 1;
  return { start, end: start + match[1].length };
}

export const VERSION_FILES = [
  { file: 'package.json', label: 'version', find: jsonVersionAt(2) },
  { file: 'package-lock.json', label: 'version (top)', find: jsonVersionAt(2) },
  { file: 'package-lock.json', label: 'version (this package)', find: jsonVersionAt(6, '"packages": {') },
  { file: 'src-tauri/tauri.conf.json', label: 'version', find: jsonVersionAt(2) },
  { file: 'src-tauri/Cargo.toml', label: 'version', find: tomlPackageVersion },
  { file: 'src-tauri/Cargo.lock', label: 'version (pitoolkit-desktop)', find: lockPackageVersion },
];

/** Every place a version is held, with what it currently says (null if the place cannot be found). */
export function readVersions(root) {
  return VERSION_FILES.map((place) => {
    const text = readFileSync(join(root, place.file), 'utf8');
    const range = place.find(text);
    return {
      file: place.file,
      label: place.label,
      version: range ? text.slice(range.start, range.end) : null,
    };
  });
}

/**
 * The single version all the files agree on. Throws, naming the files, if
 * one is missing or they disagree.
 */
export function currentVersion(root) {
  const places = readVersions(root);
  const missing = places.filter((place) => place.version === null);
  if (missing.length > 0) {
    throw new Error(`Could not find the version in: ${missing.map((p) => `${p.file} (${p.label})`).join(', ')}.`);
  }
  const distinct = [...new Set(places.map((place) => place.version))];
  if (distinct.length > 1) {
    const lines = places.map((place) => `  ${place.file} (${place.label}): ${place.version}`).join('\n');
    throw new Error(`The version files disagree:\n${lines}\nRun "node scripts/set-version.mjs <version>" to make them match.`);
  }
  return distinct[0];
}

/**
 * Writes `version` to every file. Nothing is written unless every place can
 * be found, so a failure never leaves the files half-changed.
 */
export function writeVersion(root, version) {
  if (!isValidVersion(version)) {
    throw new Error(`"${version}" is not a version. Use MAJOR.MINOR.PATCH, such as 0.3.0, or add -test.N for a test version, such as 0.3.0-test.1.`);
  }
  const texts = new Map();
  const edits = new Map();
  for (const place of VERSION_FILES) {
    if (!texts.has(place.file)) texts.set(place.file, readFileSync(join(root, place.file), 'utf8'));
    const range = place.find(texts.get(place.file));
    if (!range) throw new Error(`Could not find the version in ${place.file} (${place.label}); nothing was changed.`);
    edits.set(place.file, [...(edits.get(place.file) ?? []), range]);
  }
  const results = new Map();
  for (const [file, ranges] of edits) {
    let text = texts.get(file);
    // Later positions first, so earlier ones stay valid.
    for (const range of [...ranges].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, range.start) + version + text.slice(range.end);
    }
    if (file.endsWith('.json')) JSON.parse(text);
    results.set(file, text);
  }
  for (const [file, text] of results) writeFileSync(join(root, file), text);
  // Read back what was written, so a mistake here cannot pass unnoticed.
  const after = currentVersion(root);
  if (after !== version) throw new Error(`Wrote ${version} but the files now say ${after}.`);
}
