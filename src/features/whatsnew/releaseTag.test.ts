import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { checkReleaseTag } from '../../../scripts/check-release-tag.mjs';
import { currentVersion } from '../../../scripts/lib/versions.mjs';
import { setVersion } from '../../../scripts/set-version.mjs';
import { PROJECT_ROOT, copyProject, removeCopies, runScript } from './projectCopy';

afterEach(removeCopies);

const CHANGELOG = `# What's new in PIToolkit

## 0.4.0 (5 January 2027)

### New
- A new thing.

## 0.2.0 (26 November 2026)

### New
- Older things.
`;

/** A copy of the project whose files and changelog both say `version` (the changelog has 0.4.0 and 0.2.0). */
function projectAt(version: string): string {
  const root = copyProject();
  writeFileSync(join(root, 'CHANGELOG.md'), CHANGELOG);
  setVersion(root, version);
  return root;
}

describe('checkReleaseTag', () => {
  it('accepts a tag that matches the files and has a changelog section', () => {
    expect(checkReleaseTag('v0.4.0', projectAt('0.4.0'))).toEqual({ version: '0.4.0', prerelease: false });
  });

  it('the real project: the tag for the current version passes', () => {
    const version = currentVersion(PROJECT_ROOT);
    expect(checkReleaseTag(`v${version}`, PROJECT_ROOT).version).toBe(version);
  });

  it('marks a test tag as a pre-release, using the changelog section of the version it tests', () => {
    expect(checkReleaseTag('v0.4.0-test.1', projectAt('0.4.0-test.1'))).toEqual({
      version: '0.4.0-test.1',
      prerelease: true,
    });
  });

  it('refuses a tag that differs from the files, and says how to fix it', () => {
    const root = projectAt('0.4.0');
    expect(() => checkReleaseTag('v0.4.1', root)).toThrow(/tag is v0\.4\.1 but the files say version 0\.4\.0.*set-version\.mjs 0\.4\.1/);
    expect(() => checkReleaseTag('v0.4.0-test.1', root)).toThrow(/files say version 0\.4\.0/);
    expect(() => checkReleaseTag('v0.3.0', root)).toThrow(/files say version 0\.4\.0/);
  });

  it('refuses a tag that is not a version tag', () => {
    const root = projectAt('0.4.0');
    for (const tag of ['0.4.0', 'V0.4.0', 'v0.4', 'vnext', 'v', 'v0.4.0-rc.1', 'v0.4.0-test', 'refs/tags/v0.4.0', '', undefined]) {
      expect(() => checkReleaseTag(tag as string, root), String(tag)).toThrow(/tag/);
    }
  });

  it('refuses when the version files disagree with each other', () => {
    const root = projectAt('0.4.0');
    const path = join(root, 'package.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace('"version": "0.4.0"', '"version": "0.3.9"'));
    expect(() => checkReleaseTag('v0.4.0', root)).toThrow(/disagree/);
  });

  it('refuses when the changelog has no section for the version', () => {
    const root = projectAt('0.3.0');
    expect(() => checkReleaseTag('v0.3.0', root)).toThrow(/CHANGELOG\.md has no section for 0\.3\.0/);
    const test = projectAt('0.3.0-test.1');
    expect(() => checkReleaseTag('v0.3.0-test.1', test)).toThrow(/uses the section of 0\.3\.0/);
  });

  it('refuses when the changelog is damaged', () => {
    const root = projectAt('0.4.0');
    writeFileSync(join(root, 'CHANGELOG.md'), '## nonsense\n');
    expect(() => checkReleaseTag('v0.4.0', root)).toThrow(/CHANGELOG\.md, line 1/);
  });
});

describe('the command the workflow runs', () => {
  const script = join(PROJECT_ROOT, 'scripts/check-release-tag.mjs');

  it('succeeds and writes the outputs for GitHub Actions', () => {
    const root = projectAt('0.4.0-test.2');
    const out = join(mkdtempSync(join(tmpdir(), 'pitoolkit-output-')), 'github-output');
    writeFileSync(out, '');
    const result = runScript(script, ['v0.4.0-test.2', '--root', root], { GITHUB_OUTPUT: out });
    expect(result.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe('version=0.4.0-test.2\nprerelease=true\n');

    writeFileSync(out, '');
    const final = projectAt('0.4.0');
    expect(runScript(script, ['v0.4.0', '--root', final], { GITHUB_OUTPUT: out }).status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe('version=0.4.0\nprerelease=false\n');
  });

  it('fails with exit code 1, an error annotation and no outputs on a mismatch', () => {
    const root = projectAt('0.4.0');
    const out = join(mkdtempSync(join(tmpdir(), 'pitoolkit-output-')), 'github-output');
    writeFileSync(out, '');
    const result = runScript(script, ['v0.5.0', '--root', root], { GITHUB_OUTPUT: out });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^::error::The tag is v0\.5\.0 but the files say version 0\.4\.0/);
    expect(readFileSync(out, 'utf8')).toBe('');
  });

  it('fails when no tag is given', () => {
    expect(runScript(script, ['--root', projectAt('0.4.0')]).status).toBe(1);
  });
});

describe('the release notes command', () => {
  it('writes the section for a version, and for a test version of it', () => {
    const script = join(PROJECT_ROOT, 'scripts/release-notes.mjs');
    const root = projectAt('0.4.0');
    const dir = mkdtempSync(join(tmpdir(), 'pitoolkit-notes-'));
    const file = join(dir, 'notes.md');
    expect(runScript(script, ['0.4.0', file, '--root', root]).status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('### New\n- A new thing.\n');
    expect(runScript(script, ['0.4.0-test.3', file, '--root', root]).status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('### New\n- A new thing.\n');
    const missing = runScript(script, ['0.9.0', file, '--root', root]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/no section for 0\.9\.0/);
    expect(runScript(script, ['0.4.0', '--root', root]).status).toBe(2);
  });
});
