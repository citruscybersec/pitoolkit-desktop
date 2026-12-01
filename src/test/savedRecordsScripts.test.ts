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

// The newest migration in this repository, and the one a later version would add.
const NOW = newestMigration(ROOT);
const NEXT = NOW + 1;
const four = (n: number) => String(n).padStart(4, '0');

describe('saved records file names', () => {
  it('are named for the schema level with four digits', () => {
    expect(recordsFileNames(10)).toEqual({ db: 'records-0010.db', json: 'records-0010.json' });
    expect(recordsFileNames(123)).toEqual({ db: 'records-0123.db', json: 'records-0123.json' });
  });

  it('follow the newest file in migrations/', () => {
    expect(newestMigration(copyWith([]))).toBe(NOW);
    expect(newestMigration(copyWith([], `${four(NEXT)}_later_feature.sql`))).toBe(NEXT);
  });
});

describe('the release check for a saved records file', () => {
  it('passes for this repository', () => {
    expect(savedRecordsProblem(ROOT)).toBeNull();
  });

  it('passes when the file for the newest migration is there', () => {
    expect(savedRecordsProblem(copyWith([NOW]))).toBeNull();
  });

  it('fails after a new migration, naming the files and the command to run', () => {
    const root = copyWith([NOW], `${four(NEXT)}_later_feature.sql`);
    expect(missingRecordsFiles(root, NEXT)).toEqual([join(RECORDS_FOLDER, `records-${four(NEXT)}.db`), join(RECORDS_FOLDER, `records-${four(NEXT)}.json`)]);
    const problem = savedRecordsProblem(root);
    expect(problem).toMatch(new RegExp(`no saved records file for schema level ${NEXT}`));
    expect(problem).toMatch(/npm run fixture:records/);
  });

  it('fails when only one of the two files is there', () => {
    const root = copyWith([NOW]);
    rmSync(join(root, RECORDS_FOLDER, `records-${four(NOW)}.json`));
    expect(savedRecordsProblem(root)).toMatch(new RegExp(`records-${four(NOW)}\\.json`));
  });

  it('exits with 1 and an error line for GitHub', () => {
    const result = spawnSync('node', [join(ROOT, 'scripts', 'check-saved-records.mjs'), '--root', copyWith([], `${four(NEXT)}_x.sql`)], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(new RegExp(`^::error::There is no saved records file for schema level ${NEXT}`));
  });
});

describe('making a saved records file', () => {
  it('refuses to replace one that exists, and leaves it as it was', () => {
    const root = copyWith([NOW]);
    const result = spawnSync('node', [join(ROOT, 'scripts', 'make-records-fixture.mjs'), '--root', root], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(new RegExp(`records-${four(NOW)}\\.db already exists, and a saved records file is never replaced`));
    expect(readFileSync(join(root, RECORDS_FOLDER, `records-${four(NOW)}.db`), 'utf8')).toBe('saved');
  });
});
