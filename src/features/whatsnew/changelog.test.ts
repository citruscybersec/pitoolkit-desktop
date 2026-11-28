import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ChangelogError, findEntry, parseChangelog, parseDateText } from '../../../scripts/lib/changelog.mjs';
import { currentVersion } from '../../../scripts/lib/versions.mjs';
import { releaseNotes } from '../../../scripts/release-notes.mjs';
import { readChangelog } from './changelog';
import { PROJECT_ROOT } from './projectCopy';

const SAMPLE = `# What's new in PIToolkit

## 0.3.0 (3 December 2026)

Two lines about the version
that continue here.

### New

- You can now do a thing.
- You can now do another thing,
  and this one is long enough to wrap.

### After updating

Do this once.

## 0.2.0 (26 November 2026)

### Fixed
- A fix.
`;

describe('the real CHANGELOG.md', () => {
  const text = readFileSync(join(PROJECT_ROOT, 'CHANGELOG.md'), 'utf8');

  it('has a section for the current version', () => {
    const version = currentVersion(PROJECT_ROOT);
    const entry = findEntry(parseChangelog(text), version);
    expect(entry, `CHANGELOG.md needs a "## ${version} (date)" section`).not.toBeNull();
    expect(entry?.markdown.length).toBeGreaterThan(20);
  });

  it('has 0.1.0 and 0.2.0, both dated 26 November 2026, newest first', () => {
    const entries = parseChangelog(text);
    const byVersion = new Map(entries.map((entry) => [entry.version, entry]));
    expect(byVersion.get('0.1.0')?.date).toBe('2026-11-26');
    expect(byVersion.get('0.2.0')?.date).toBe('2026-11-26');
    expect(entries.map((entry) => entry.version).indexOf('0.2.0')).toBeLessThan(
      entries.map((entry) => entry.version).indexOf('0.1.0'),
    );
  });

  it('is written for the investigator: no commit hashes, no code words', () => {
    expect(text).not.toMatch(/\b[0-9a-f]{7,40}\b/);
    expect(text).not.toMatch(/\b(migration|repo\.ts|SQL|TypeScript|Tauri|commit|refactor|API)\b/i);
  });

  it('is what the app bundles', () => {
    const result = readChangelog();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.entries.map((e) => e.version)).toEqual(parseChangelog(text).map((e) => e.version));
  });
});

describe('parseChangelog', () => {
  it('reads versions, dates, groups, bullets and paragraphs', () => {
    const entries = parseChangelog(SAMPLE);
    expect(entries.map((entry) => [entry.version, entry.date, entry.dateText])).toEqual([
      ['0.3.0', '2026-12-03', '3 December 2026'],
      ['0.2.0', '2026-11-26', '26 November 2026'],
    ]);
    const [latest, earlier] = entries;
    expect(latest.intro).toEqual(['Two lines about the version that continue here.']);
    expect(latest.sections.map((section) => section.title)).toEqual(['New', 'After updating']);
    expect(latest.sections[0].blocks).toEqual([
      { kind: 'bullet', text: 'You can now do a thing.' },
      { kind: 'bullet', text: 'You can now do another thing, and this one is long enough to wrap.' },
    ]);
    expect(latest.sections[1].blocks).toEqual([{ kind: 'paragraph', text: 'Do this once.' }]);
    expect(earlier.sections[0].blocks).toEqual([{ kind: 'bullet', text: 'A fix.' }]);
  });

  it('keeps each version\'s own text as its release notes, without the version heading', () => {
    const [latest, earlier] = parseChangelog(SAMPLE);
    expect(latest.markdown.startsWith('Two lines about the version')).toBe(true);
    expect(latest.markdown).toContain('### After updating');
    expect(latest.markdown).not.toContain('0.3.0');
    expect(latest.markdown).not.toContain('A fix.');
    expect(earlier.markdown).toBe('### Fixed\n- A fix.');
  });

  it('reads Windows line endings and a byte order mark', () => {
    const entries = parseChangelog(`﻿${SAMPLE.replace(/\n/g, '\r\n')}`);
    expect(entries).toHaveLength(2);
    expect(entries[0].sections[0].blocks).toHaveLength(2);
    expect(entries[0].markdown).not.toContain('\r');
  });

  it('reads a test version heading', () => {
    const entries = parseChangelog('## 0.3.0 (3 December 2026)\n### New\n- A.\n\n## 0.3.0-test.1 (1 December 2026)\n### New\n- B.\n');
    expect(entries.map((entry) => entry.version)).toEqual(['0.3.0', '0.3.0-test.1']);
  });

  const bad: [string, string, RegExp][] = [
    ['an empty file', '', /empty/],
    ['only whitespace', '  \n\n', /empty/],
    ['no version section', '# Title\n\nSome words.\n', /text found before the first version heading/],
    ['a title and nothing else', '# Title\n', /no version section/],
    ['a heading with no date', '## 0.2.0\n- x\n', /expected a heading like/],
    ['a version that is not a version', '## 0.2 (26 November 2026)\n### New\n- x\n', /not a version/],
    ['a date that is not a date', '## 0.2.0 (31 November 2026)\n### New\n- x\n', /not a date/],
    ['a month that does not exist', '## 0.2.0 (26 Novembre 2026)\n### New\n- x\n', /not a date/],
    ['an ISO date', '## 0.2.0 (2026-11-26)\n### New\n- x\n', /not a date/],
    ['the same version twice', '## 0.2.0 (26 November 2026)\n### New\n- x\n## 0.2.0 (26 November 2026)\n### New\n- y\n', /appears twice/],
    ['versions oldest first', '## 0.1.0 (26 November 2026)\n### New\n- x\n## 0.2.0 (26 November 2026)\n### New\n- y\n', /newest first/],
    ['a version with no text', '## 0.2.0 (26 November 2026)\n\n## 0.1.0 (26 November 2026)\n### New\n- x\n', /version 0\.2\.0 has no text/],
    ['a bullet with no group', '## 0.2.0 (26 November 2026)\n- x\n', /must sit under a "###" heading/],
    ['a group with no title', '## 0.2.0 (26 November 2026)\n###\n- x\n', /unexpected heading|no title/],
    ['a heading level that is not used', '## 0.2.0 (26 November 2026)\n#### Deep\n- x\n', /unexpected heading/],
  ];
  it.each(bad)('rejects %s', (_name, text, message) => {
    expect(() => parseChangelog(text)).toThrow(ChangelogError);
    expect(() => parseChangelog(text)).toThrow(message);
  });

  it('names the line that is wrong', () => {
    try {
      parseChangelog('# T\n\n## 0.2.0 (26 November 2026)\n### New\n- x\n\n## oops\n');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ChangelogError);
      expect((error as ChangelogError).line).toBe(7);
      expect((error as Error).message).toContain('line 7');
    }
  });
});

describe('parseDateText', () => {
  it('turns a written date into YYYY-MM-DD without a time zone shift', () => {
    expect(parseDateText('26 November 2026')).toBe('2026-11-26');
    expect(parseDateText('1 january 2027')).toBe('2027-01-01');
    expect(parseDateText('29 February 2028')).toBe('2028-02-29');
  });
  it('refuses dates that do not exist', () => {
    expect(parseDateText('29 February 2027')).toBeNull();
    expect(parseDateText('0 May 2026')).toBeNull();
    expect(parseDateText('May 5 2026')).toBeNull();
  });
});

describe('findEntry and release notes', () => {
  const entries = parseChangelog(SAMPLE);

  it('finds an exact version', () => {
    expect(findEntry(entries, '0.2.0')?.dateText).toBe('26 November 2026');
    expect(findEntry(entries, '0.9.0')).toBeNull();
  });

  it('gives a test version the notes of the version it tests', () => {
    expect(findEntry(entries, '0.3.0-test.2')?.version).toBe('0.3.0');
    expect(findEntry(entries, '0.4.0-test.1')).toBeNull();
  });

  it('writes a version\'s notes for the release', () => {
    const notes = releaseNotes(PROJECT_ROOT, currentVersion(PROJECT_ROOT));
    // Whatever groups that version has: a small release may have no "New".
    expect(notes).toMatch(/^### (New|Changed|Fixed)$/m);
    expect(notes.endsWith('\n')).toBe(true);
    expect(notes).not.toContain('# What');
    expect(() => releaseNotes(PROJECT_ROOT, '99.0.0')).toThrow(/no section for 99\.0\.0/);
    expect(() => releaseNotes(PROJECT_ROOT, 'banana')).toThrow(/not a version/);
  });
});

describe('code the app bundles', () => {
  it('does not use Node modules, which a browser cannot load', () => {
    for (const file of ['scripts/lib/changelog.mjs', 'scripts/lib/semver.mjs']) {
      expect(readFileSync(join(PROJECT_ROOT, file), 'utf8'), file).not.toMatch(/from 'node:|require\(/);
    }
  });
});
