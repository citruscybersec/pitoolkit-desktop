import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDb } from '../../lib/db';
import { createTestDb } from '../../test/db';
import { caseFoldersFor, checkCaseFolders, folderCheckSentence } from './folderCheck';

// The folders that "cannot be reached", and every list the bridge was given.
const gone = new Set<string>();
const calls: string[][] = [];
vi.mock('../../lib/files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/files')>();
  return {
    ...actual,
    folderExists: async () => {
      throw new Error('the check must not look at one folder at a time');
    },
    unreachableFolders: async (paths: readonly string[]) => {
      calls.push([...paths]);
      return paths.flatMap((path, at) => (gone.has(path) ? [at] : []));
    },
  };
});

beforeEach(async () => {
  await createTestDb();
  gone.clear();
  calls.length = 0;
});

async function addCase(title: string, status: string, folder: string) {
  const db = await getDb();
  await db.execute('INSERT INTO cases (title, status, folder_path) VALUES ($1, $2, $3)', [title, status, folder]);
}

describe('the cases a check covers', () => {
  it('takes open and on-hold cases as open, closed ones only when asked, newest first', async () => {
    await addCase('Harlow surveillance', 'open', 'Z:\\Cases\\Harlow');
    await addCase('Okafor background check', 'closed', 'Z:\\Cases\\Okafor');
    await addCase('Brightwater locate', 'on_hold', '\\\\DS220\\Cases\\Brightwater');
    await addCase('Odd status from outside the app', 'archived', 'Z:\\Cases\\Odd');
    expect((await caseFoldersFor('open')).map((c) => c.title)).toEqual([
      'Odd status from outside the app',
      'Brightwater locate',
      'Harlow surveillance',
    ]);
    expect((await caseFoldersFor('closed')).map((c) => c.folderPath)).toEqual(['Z:\\Cases\\Okafor']);
  });
});

describe('a check', () => {
  it('sends one list across the bridge, with the other folders after the cases, and names only what cannot be reached', async () => {
    await addCase('Harlow surveillance', 'open', 'Z:\\Cases\\Harlow');
    await addCase('Brightwater locate', 'open', 'Z:\\Cases\\Brightwater');
    await addCase('Okafor background check', 'closed', 'Z:\\Cases\\Okafor');
    gone.add('Z:\\Cases\\Brightwater');
    gone.add('Z:\\Cases\\Okafor');
    gone.add('E:\\Backups');
    const others = [
      { label: 'Backup folder', path: 'E:\\Backups' },
      { label: 'Templates folder', path: 'Z:\\Templates' },
    ];
    const open = await checkCaseFolders('open', others);
    expect(calls).toEqual([['Z:\\Cases\\Brightwater', 'Z:\\Cases\\Harlow', 'E:\\Backups', 'Z:\\Templates']]);
    expect(open.checked).toBe(2);
    expect(open.unreachable.map((c) => c.title)).toEqual(['Brightwater locate']);
    expect(open.otherUnreachable).toEqual([others[0]]);

    const closed = await checkCaseFolders('closed');
    expect(calls).toHaveLength(2);
    expect(closed.unreachable.map((c) => c.title)).toEqual(['Okafor background check']);
    expect(closed.otherUnreachable).toEqual([]);
  });

  it('with no cases and nothing else to check, asks the bridge nothing that costs anything', async () => {
    const open = await checkCaseFolders('open');
    expect(open).toEqual({ scope: 'open', checked: 0, unreachable: [], otherUnreachable: [] });
    expect(calls).toEqual([[]]);
  });
});

describe('what a check says', () => {
  const folder = { id: 1, title: 'Harlow surveillance', folderPath: 'Z:\\Cases\\Harlow' };
  const some = (n: number) => Array.from({ length: n }, () => folder);
  it('says how many were checked and how many cannot be reached, in plain words', () => {
    expect(folderCheckSentence({ scope: 'open', checked: 214, unreachable: some(2) })).toBe(
      'Checked 214 open cases’ folders. 2 cannot be reached.',
    );
    expect(folderCheckSentence({ scope: 'open', checked: 3000, unreachable: [] })).toBe(
      'Checked 3,000 open cases’ folders. All can be reached.',
    );
    expect(folderCheckSentence({ scope: 'closed', checked: 20000, unreachable: some(20000) })).toBe(
      'Checked 20,000 closed cases’ folders. None can be reached.',
    );
    expect(folderCheckSentence({ scope: 'open', checked: 1, unreachable: [] })).toBe('Checked 1 open case’s folder. It can be reached.');
    expect(folderCheckSentence({ scope: 'closed', checked: 1, unreachable: some(1) })).toBe(
      'Checked 1 closed case’s folder. It cannot be reached.',
    );
    expect(folderCheckSentence({ scope: 'open', checked: 0, unreachable: [] })).toBe('There are no open cases.');
    expect(folderCheckSentence({ scope: 'closed', checked: 0, unreachable: [] })).toBe('There are no closed cases.');
  });
});
