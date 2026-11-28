import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  compareVersions,
  currentVersion,
  isTestVersion,
  isValidVersion,
  readVersions,
  writeVersion,
} from '../../../scripts/lib/versions.mjs';
import { setVersion } from '../../../scripts/set-version.mjs';
import { COPIED_FILES, PROJECT_ROOT, copyProject, removeCopies, runScript } from './projectCopy';

afterEach(removeCopies);

const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');

describe('the version in the real files', () => {
  it('is the same in every file that holds it', () => {
    const places = readVersions(PROJECT_ROOT);
    // package.json, package-lock.json twice, tauri.conf.json, Cargo.toml, Cargo.lock
    expect(places).toHaveLength(6);
    for (const place of places) expect(place.version, `${place.file} (${place.label})`).not.toBeNull();
    expect(new Set(places.map((place) => place.version)).size, JSON.stringify(places)).toBe(1);
    expect(isValidVersion(currentVersion(PROJECT_ROOT))).toBe(true);
  });

  it('is the version the app is built with', () => {
    const packageJson = JSON.parse(read(PROJECT_ROOT, 'package.json')) as { version: string };
    const tauriConfig = JSON.parse(read(PROJECT_ROOT, 'src-tauri/tauri.conf.json')) as { version: string };
    expect(tauriConfig.version).toBe(packageJson.version);
    expect(currentVersion(PROJECT_ROOT)).toBe(packageJson.version);
  });
});

describe('a disagreement is caught', () => {
  it('names the file that differs', () => {
    const root = copyProject();
    const path = join(root, 'src-tauri/Cargo.toml');
    writeFileSync(path, readFileSync(path, 'utf8').replace(/^version = "[^"]*"/m, 'version = "9.9.9"'));
    expect(() => currentVersion(root)).toThrow(/disagree[\s\S]*src-tauri\/Cargo\.toml[^\n]*9\.9\.9/);
  });

  // The patterns below allow CRLF: a Windows checkout of these files has it.
  it('catches a stale version in the lock file for this package only', () => {
    const root = copyProject();
    const path = join(root, 'src-tauri/Cargo.lock');
    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace(/(name = "pitoolkit-desktop"\r?\nversion = )"[^"]*"/, '$1"0.0.1"'),
    );
    expect(() => currentVersion(root)).toThrow(/Cargo\.lock/);
  });

  it('catches the package-lock entry for the package itself', () => {
    const root = copyProject();
    const path = join(root, 'package-lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8')) as { packages: { '': { version: string } } };
    lock.packages[''].version = '0.0.1';
    writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
    expect(() => currentVersion(root)).toThrow(/package-lock\.json/);
  });

  it('says so when a file has no version to find', () => {
    const root = copyProject();
    writeFileSync(join(root, 'src-tauri/Cargo.toml'), '[package]\nname = "x"\n');
    expect(() => currentVersion(root)).toThrow(/Could not find the version in: src-tauri\/Cargo\.toml/);
  });
});

describe('set-version', () => {
  it('writes the version to every file and changes nothing else', () => {
    const root = copyProject();
    const before = new Map(COPIED_FILES.map((file) => [file, read(root, file)]));
    const old = currentVersion(root);
    setVersion(root, '9.8.7');

    expect(currentVersion(root)).toBe('9.8.7');
    // How many lines each file should have changed: the lock file holds the version twice.
    const expectedChanges: Record<string, number> = {
      'package.json': 1,
      'package-lock.json': 2,
      'src-tauri/tauri.conf.json': 1,
      'src-tauri/Cargo.toml': 1,
      'src-tauri/Cargo.lock': 1,
    };
    for (const [file, count] of Object.entries(expectedChanges)) {
      const was = before.get(file)!.split('\n');
      const now = read(root, file).split('\n');
      expect(now.length, file).toBe(was.length);
      const changed = now.flatMap((line, index) => (line === was[index] ? [] : [[was[index], line]]));
      expect(changed, file).toHaveLength(count);
      for (const [from, to] of changed) expect(to, file).toBe(from.replace(old, '9.8.7'));
    }
    expect(read(root, 'CHANGELOG.md')).toBe(before.get('CHANGELOG.md'));
    // Still valid JSON.
    for (const file of ['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json']) {
      expect(() => JSON.parse(read(root, file)), file).not.toThrow();
    }
  });

  it('leaves other packages in the lock files alone', () => {
    const root = copyProject();
    const lockBefore = JSON.parse(read(root, 'package-lock.json')) as { packages: Record<string, { version?: string }> };
    setVersion(root, '1.0.0');
    const lockAfter = JSON.parse(read(root, 'package-lock.json')) as { packages: Record<string, { version?: string }> };
    for (const [name, entry] of Object.entries(lockBefore.packages)) {
      if (name === '') continue;
      expect(lockAfter.packages[name].version, name).toBe(entry.version);
    }
    expect(lockAfter.packages[''].version).toBe('1.0.0');
    expect((lockAfter as unknown as { version: string }).version).toBe('1.0.0');
    const cargoLock = read(root, 'src-tauri/Cargo.lock');
    expect(cargoLock).toMatch(/name = "pitoolkit-desktop"\r?\nversion = "1\.0\.0"/);
    expect(cargoLock).toMatch(/name = "tauri"\r?\nversion = "\d+\.\d+\.\d+"/);
  });

  it('accepts a test version', () => {
    const root = copyProject();
    setVersion(root, '0.3.0-test.1');
    expect(currentVersion(root)).toBe('0.3.0-test.1');
  });

  it.each(['', '1', '1.2', '1.2.3.4', 'v1.2.3', '01.2.3', '1.2.3-beta.1', '1.2.3-test', '1.2.3-test.0', '1.2.3-test.1.2', '1.2.3+5', ' 1.2.3', '1.2.3\n'])(
    'refuses "%s" and changes nothing',
    (bad) => {
      const root = copyProject();
      const before = new Map(COPIED_FILES.map((file) => [file, read(root, file)]));
      expect(() => setVersion(root, bad)).toThrow(/is not a version/);
      for (const file of COPIED_FILES) expect(read(root, file), file).toBe(before.get(file));
    },
  );

  it('changes nothing if one of the files cannot be updated', () => {
    const root = copyProject();
    writeFileSync(join(root, 'src-tauri/Cargo.lock'), '# a lock file with no package entry\n');
    const before = read(root, 'package.json');
    expect(() => writeVersion(root, '0.3.0')).toThrow(/nothing was changed/);
    expect(read(root, 'package.json')).toBe(before);
  });

  it('reminds the person to write the changelog entry', () => {
    const root = copyProject();
    expect(setVersion(root, '7.0.0').join('\n')).toMatch(/Next: add a "## 7\.0\.0 \(date\)" section/);
    expect(setVersion(root, '0.2.0').join('\n')).not.toMatch(/Next:/);
    expect(setVersion(root, '0.2.1-test.1').join('\n')).toMatch(/"## 0\.2\.1 \(date\)"/);
  });

  it('works from the command line, and exits with an error for a bad version', () => {
    const root = copyProject();
    const script = join(PROJECT_ROOT, 'scripts/set-version.mjs');
    const out = execFileSync('node', [script, '0.4.0', '--root', root], { stdio: 'pipe' }).toString();
    expect(out).toMatch(/Version is now 0\.4\.0/);
    expect(currentVersion(root)).toBe('0.4.0');

    const failure = runScript(script, ['banana', '--root', root]);
    expect(failure.status).toBe(1);
    expect(failure.stderr).toMatch(/"banana" is not a version/);
    expect(runScript(script, ['--root', root]).status).toBe(2);
    expect(currentVersion(root)).toBe('0.4.0');
  });
});

describe('comparing versions', () => {
  it('orders numbers, not text', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0', '0.2.0')).toBe(0);
  });

  it('puts a test version before its release and orders test numbers', () => {
    expect(compareVersions('0.3.0-test.1', '0.3.0')).toBeLessThan(0);
    expect(compareVersions('0.3.0-test.2', '0.3.0-test.1')).toBeGreaterThan(0);
    expect(compareVersions('0.3.0-test.10', '0.3.0-test.9')).toBeGreaterThan(0);
    expect(compareVersions('0.3.0-test.1', '0.2.9')).toBeGreaterThan(0);
  });

  it('refuses text that is not a version', () => {
    expect(() => compareVersions('x', '1.0.0')).toThrow();
    expect(isTestVersion('0.3.0-test.1')).toBe(true);
    expect(isTestVersion('0.3.0')).toBe(false);
  });
});
