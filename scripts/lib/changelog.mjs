// Reads CHANGELOG.md. One parser serves the release workflow (the release
// notes), the tests and the app's "What's new" screen, so there is one
// source of truth.
//
// The file looks like this:
//
//   # What's new in PIToolkit
//
//   ## 0.2.0 (26 November 2026)
//
//   A line or two about the version (optional).
//
//   ### New
//   - Something the investigator can now do.
//
//   ### After updating
//   - Something they must do.
//
// Versions are newest first. Each bullet is one item; a line indented under a
// bullet continues it. Anything else under a heading is a paragraph.

import { compareVersions, isTestVersion, isValidVersion } from './semver.mjs';

export class ChangelogError extends Error {
  constructor(message, line) {
    super(line ? `CHANGELOG.md, line ${line}: ${message}` : `CHANGELOG.md: ${message}`);
    this.name = 'ChangelogError';
    this.line = line ?? null;
  }
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "26 November 2026" to "2026-11-26", or null if it is not a real date. */
export function parseDateText(text) {
  const match = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(text.trim());
  if (!match) return null;
  const month = MONTHS.findIndex((name) => name.toLowerCase() === match[2].toLowerCase());
  if (month === -1) return null;
  const day = Number(match[1]);
  const year = Number(match[3]);
  // A local date built from parts, never from a YYYY-MM-DD string.
  const check = new Date(year, month, day);
  if (check.getFullYear() !== year || check.getMonth() !== month || check.getDate() !== day) return null;
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const VERSION_HEADING = /^##\s+(\S+)\s+\((.+)\)\s*$/;

/**
 * Parses the whole file. Returns the entries newest first. Throws a
 * `ChangelogError` that names the line if the file is not in the expected shape.
 *
 * Each entry: `{ version, date, dateText, intro, sections, markdown }` where
 * `intro` is a list of paragraphs, `sections` is `{ title, blocks }[]` with
 * blocks `{ kind: 'paragraph' | 'bullet', text }`, and `markdown` is the
 * entry's text without its version heading (used as the release notes).
 */
export function parseChangelog(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new ChangelogError('the file is empty.');
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const entries = [];
  let entry = null;
  let section = null;
  let bodyStart = 0;
  let last = null; // the block a continuation line would extend

  const finish = (endIndex) => {
    if (!entry) return;
    entry.markdown = lines.slice(bodyStart, endIndex).join('\n').trim();
    if (entry.markdown === '') throw new ChangelogError(`version ${entry.version} has no text.`, entry.line);
    entries.push(entry);
  };

  lines.forEach((raw, index) => {
    const lineNumber = index + 1;
    const line = raw.replace(/\s+$/, '');
    if (/^#(\s|$)/.test(line) && !entry) return; // the file title
    if (/^##(\s|$)/.test(line)) {
      finish(index);
      const heading = VERSION_HEADING.exec(line);
      if (!heading) {
        throw new ChangelogError(`expected a heading like "## 0.2.0 (26 November 2026)", found "${line}".`, lineNumber);
      }
      const [, version, dateText] = heading;
      if (!isValidVersion(version)) {
        throw new ChangelogError(`"${version}" is not a version like 1.2.3 or 1.2.3-test.1.`, lineNumber);
      }
      const date = parseDateText(dateText);
      if (!date) throw new ChangelogError(`"${dateText}" is not a date like "26 November 2026".`, lineNumber);
      if (entries.some((existing) => existing.version === version)) {
        throw new ChangelogError(`version ${version} appears twice.`, lineNumber);
      }
      const previous = entries[entries.length - 1];
      if (previous && compareVersions(version, previous.version) >= 0) {
        throw new ChangelogError(`version ${version} must come below ${previous.version}: newest first.`, lineNumber);
      }
      entry = { version, date, dateText, intro: [], sections: [], markdown: '', line: lineNumber };
      section = null;
      last = null;
      bodyStart = index + 1;
      return;
    }
    if (!entry) {
      if (line.trim() !== '') throw new ChangelogError('text found before the first version heading.', lineNumber);
      return;
    }
    if (/^###(\s|$)/.test(line)) {
      const title = line.replace(/^###/, '').trim();
      if (title === '') throw new ChangelogError('a "###" heading has no title.', lineNumber);
      section = { title, blocks: [] };
      entry.sections.push(section);
      last = null;
      return;
    }
    if (/^#{1,6}(\s|$)/.test(line)) {
      throw new ChangelogError(`unexpected heading "${line}". Use "##" for versions and "###" for groups.`, lineNumber);
    }
    if (line.trim() === '') {
      last = null;
      return;
    }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      if (!section) throw new ChangelogError('a bullet must sit under a "###" heading.', lineNumber);
      last = { kind: 'bullet', text: bullet[1].trim() };
      section.blocks.push(last);
      return;
    }
    if (/^\s+\S/.test(line) && last && last.kind === 'bullet') {
      last.text += ` ${line.trim()}`;
      return;
    }
    const content = line.trim();
    if (last && last.kind === 'paragraph') {
      last.text += ` ${content}`;
      return;
    }
    last = { kind: 'paragraph', text: content };
    if (section) section.blocks.push(last);
    else entry.intro.push(last);
  });
  finish(lines.length);

  if (entries.length === 0) throw new ChangelogError('there is no version section.');
  for (const found of entries) {
    found.intro = found.intro.map((block) => block.text);
    delete found.line;
  }
  return entries;
}

/**
 * The entry for `version`, or null. A test version (0.3.0-test.1) has no
 * entry of its own unless one is written: it uses the entry for the version
 * it is a test of (0.3.0), so the notes are written once.
 */
export function findEntry(entries, version) {
  const exact = entries.find((entry) => entry.version === version);
  if (exact) return exact;
  if (isTestVersion(version)) {
    const base = version.replace(/-test\.\d+$/, '');
    return entries.find((entry) => entry.version === base) ?? null;
  }
  return null;
}
