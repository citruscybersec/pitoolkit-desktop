// The scripts around the saved records files: the one that makes a file, and
// the release workflow's check that one exists for the current schema.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { savedRecordsProblem } from '../../scripts/check-saved-records.mjs';
import { missingRecordsFiles, newestMigration, RECORDS_FOLDER, recordsFileNames } from '../../scripts/lib/records.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A folder with a copy of migrations/ and, optionally, saved files at the given levels. */
function copyWith(levels: number[], extraMigration?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'pitoolkit-records-test-'));
  folders.push(root);
  cpSync(join(ROOT, 'migrations'), join(root, 'migrations'), { recursive: true });
  if (extraMigration) writeFileSync(join(root, 'migrations', extraMigration), 'CREATE TABLE later_feature (id INTEGER PRIMARY KEY);\n');
  mkdirSync(join(root, RECORDS_FOLDER), { recursive: true });
  for (const level of levels) {
    const names = recordsFileNames(level);
    writeFileSync(join(root, RECORDS_FOLDER, names.db), 'saved');
    writeFileSync(join(root, RECORDS_FOLDER, names.json), '{}');
  }
  return root;
}

describe('saved records file names', () => {
  it('are named for the schema level with four digits', () => {
    expect(recordsFileNames(10)).toEqual({ db: 'records-0010.db', json: 'records-0010.json' });
    expect(recordsFileNames(123)).toEqual({ db: 'records-0123.db', json: 'records-0123.json' });
  });

  it('follow the newest file in migrations/', () => {
    expect(newestMigration(copyWith([]))).toBe(10);
    expect(newestMigration(copyWith([], '0011_later_feature.sql'))).toBe(11);
  });
});

describe('the release check for a saved records file', () => {
  it('passes for this repository', () => {
    expect(savedRecordsProblem(ROOT)).toBeNull();
  });

  it('passes when the file for the newest migration is there', () => {
    expect(savedRecordsProblem(copyWith([10]))).toBeNull();
  });

  it('fails after a new migration, naming the files and the command to run', () => {
    const root = copyWith([10], '0011_later_feature.sql');
    expect(missingRecordsFiles(root, 11)).toEqual([join(RECORDS_FOLDER, 'records-0011.db'), join(RECORDS_FOLDER, 'records-0011.json')]);
    const problem = savedRecordsProblem(root);
    expect(problem).toMatch(/no saved records file for schema level 11/);
    expect(problem).toMatch(/npm run fixture:records/);
  });

  it('fails when only one of the two files is there', () => {
    const root = copyWith([10]);
    rmSync(join(root, RECORDS_FOLDER, 'records-0010.json'));
    expect(savedRecordsProblem(root)).toMatch(/records-0010\.json/);
  });

  it('exits with 1 and an error line for GitHub', () => {
    const result = spawnSync('node', [join(ROOT, 'scripts', 'check-saved-records.mjs'), '--root', copyWith([], '0011_x.sql')], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^::error::There is no saved records file for schema level 11/);
  });
});

describe('making a saved records file', () => {
  it('refuses to replace one that exists, and leaves it as it was', () => {
    const root = copyWith([10]);
    const result = spawnSync('node', [join(ROOT, 'scripts', 'make-records-fixture.mjs'), '--root', root], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/records-0010\.db already exists, and a saved records file is never replaced/);
    expect(readFileSync(join(root, RECORDS_FOLDER, 'records-0010.db'), 'utf8')).toBe('saved');
  });
});
