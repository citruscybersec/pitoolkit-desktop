import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDb } from '../../lib/db';
import { createCase, listCases } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { applyLocationChange, locationProblem, parentFolder, previewLocationChange } from './locations';

// As if installed in the usual place.
const PROGRAM = 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit';
vi.mock('../../lib/folders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/folders')>();
  const installed = { program: 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit', data: [], documents: null };
  return { ...actual, appFolderRefusal: async (folder: string) => actual.appFolderRefusalFor(folder, installed) };
});

beforeEach(async () => {
  await createTestDb();
});

async function addCases(paths: string[]) {
  for (const [n, folderPath] of paths.entries()) {
    await createCase({ title: `Case ${n + 1}`, folderPath });
  }
}

/** Every case's folder, by title, after the change. */
async function foldersByTitle(): Promise<Record<string, string>> {
  const cases = await listCases();
  return Object.fromEntries(cases.map((c) => [c.title, c.folderPath]));
}

describe('the program folder', () => {
  it('can be the old location, so cases kept there can be moved out', async () => {
    await addCases([`${PROGRAM}\\Cases\\Harlow`, `${PROGRAM}\\Cases\\Okafor`]);
    expect(await applyLocationChange(`${PROGRAM}\\Cases`, 'C:\\Users\\Dana\\Documents\\Cases')).toBe(2);
    expect(await foldersByTitle()).toEqual({
      'Case 1': 'C:\\Users\\Dana\\Documents\\Cases\\Harlow',
      'Case 2': 'C:\\Users\\Dana\\Documents\\Cases\\Okafor',
    });
  });

  it('is never the new location, and nothing changes', async () => {
    await addCases(['Z:\\Cases\\Harlow']);
    await expect(applyLocationChange('Z:\\Cases', `${PROGRAM.toLowerCase()}/cases/`)).rejects.toThrow(/Nothing was changed.*installed in/);
    expect(await foldersByTitle()).toEqual({ 'Case 1': 'Z:\\Cases\\Harlow' });
  });
});

describe('the location change', () => {
  it('moves folders inside the old location and leaves a near-miss alone', async () => {
    await addCases([
      'Z:\\Cases\\Harlow',
      'Z:\\Cases',
      'Z:\\CasesOld\\Smith',
      'Z:\\Cases Old\\Jones',
      'Y:\\Cases\\Other drive',
    ]);
    expect(await applyLocationChange('Z:\\Cases', '\\\\DS220\\Cases')).toBe(2);
    expect(await foldersByTitle()).toEqual({
      'Case 1': '\\\\DS220\\Cases\\Harlow',
      'Case 2': '\\\\DS220\\Cases',
      'Case 3': 'Z:\\CasesOld\\Smith',
      'Case 4': 'Z:\\Cases Old\\Jones',
      'Case 5': 'Y:\\Cases\\Other drive',
    });
  });

  it('matches regardless of case and of which slash was used, in either the stored path or the typed one', async () => {
    await addCases(['z:/cases/Harlow', 'Z:\\CASES\\Okafor/2026', 'Z:/Cases\\Mixed']);
    expect(await applyLocationChange('Z:\\Cases', 'E:\\Work')).toBe(3);
    expect(await foldersByTitle()).toEqual({
      'Case 1': 'E:\\Work/Harlow',
      'Case 2': 'E:\\Work\\Okafor/2026',
      'Case 3': 'E:\\Work\\Mixed',
    });

    await createTestDb();
    await addCases(['Z:\\Cases\\Harlow']);
    expect(await applyLocationChange('z:/CASES', 'E:/Work')).toBe(1);
    expect(await foldersByTitle()).toEqual({ 'Case 1': 'E:/Work\\Harlow' });
  });

  it('ignores a trailing separator on either location and on the stored path', async () => {
    await addCases(['Z:\\Cases\\Harlow\\', 'Z:\\Cases\\']);
    expect(await applyLocationChange('Z:\\Cases\\', 'E:\\Work\\\\')).toBe(2);
    expect(await foldersByTitle()).toEqual({ 'Case 1': 'E:\\Work\\Harlow\\', 'Case 2': 'E:\\Work\\' });

    await createTestDb();
    await addCases(['Z:\\Harlow', 'Z:\\Okafor']);
    // A whole drive: `Z:\` becomes `E:\`.
    expect(await applyLocationChange('Z:\\', 'E:\\')).toBe(2);
    expect(await foldersByTitle()).toEqual({ 'Case 1': 'E:\\Harlow', 'Case 2': 'E:\\Okafor' });
  });

  it('treats % and _ in folder names as ordinary characters', async () => {
    await addCases([
      'Z:\\100%_done\\Harlow',
      'Z:\\100xxdone\\Wildcard would match',
      'Z:\\100%Adone\\Underscore would match',
      'Z:\\100%_done_2\\Longer name',
    ]);
    expect(await applyLocationChange('Z:\\100%_done', 'E:\\Finished')).toBe(1);
    expect(await foldersByTitle()).toEqual({
      'Case 1': 'E:\\Finished\\Harlow',
      'Case 2': 'Z:\\100xxdone\\Wildcard would match',
      'Case 3': 'Z:\\100%Adone\\Underscore would match',
      'Case 4': 'Z:\\100%_done_2\\Longer name',
    });
  });

  it('handles network (UNC) locations', async () => {
    await addCases(['\\\\DS220\\Cases\\Harlow', '\\\\ds220\\cases2\\Not this', '\\\\DS220\\Cases']);
    expect(await applyLocationChange('\\\\DS220\\Cases', 'Z:\\Cases')).toBe(2);
    expect(await foldersByTitle()).toEqual({
      'Case 1': 'Z:\\Cases\\Harlow',
      'Case 2': '\\\\ds220\\cases2\\Not this',
      'Case 3': 'Z:\\Cases',
    });
  });

  it('is a single UPDATE statement', async () => {
    await addCases(['Z:\\Cases\\A', 'Z:\\Cases\\B']);
    const db = await getDb();
    const execute = vi.spyOn(db, 'execute');
    await applyLocationChange('Z:\\Cases', 'E:\\Work');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toMatch(/^UPDATE cases SET folder_path = /);
    expect(execute.mock.calls[0][0]).not.toMatch(/LIKE/i);
  });

  it('refuses blank, same and over-long locations, and changes nothing', async () => {
    await addCases(['Z:\\Cases\\A']);
    await expect(applyLocationChange('  ', 'E:\\Work')).rejects.toThrow(/old location/);
    await expect(applyLocationChange('\\\\', 'E:\\Work')).rejects.toThrow(/old location/);
    await expect(applyLocationChange('Z:\\Cases', ' / ')).rejects.toThrow(/new location/);
    await expect(applyLocationChange('Z:\\Cases', 'z:/cases/')).rejects.toThrow(/the same/);
    await expect(applyLocationChange('Z:\\Cases', `E:\\${'x'.repeat(1000)}`)).rejects.toThrow(/at most/);
    expect(await foldersByTitle()).toEqual({ 'Case 1': 'Z:\\Cases\\A' });
    expect(locationProblem('Z:\\Cases', 'E:\\Work')).toBeNull();
  });

  it('reports 0 when no case is in the old location', async () => {
    await addCases(['Z:\\Cases\\A']);
    expect(await applyLocationChange('Q:\\Nowhere', 'E:\\Work')).toBe(0);
  });
});

describe('the preview', () => {
  it('lists exactly the cases the change would make, with before and after, and changes nothing', async () => {
    await addCases(['Z:\\Cases\\Okafor', 'Z:\\CasesOld\\Smith', 'z:/cases/Harlow', 'Z:\\Cases']);
    const preview = await previewLocationChange('Z:\\Cases\\', '\\\\DS220\\Cases');
    expect(preview).toEqual([
      { caseId: 1, title: 'Case 1', before: 'Z:\\Cases\\Okafor', after: '\\\\DS220\\Cases\\Okafor' },
      { caseId: 3, title: 'Case 3', before: 'z:/cases/Harlow', after: '\\\\DS220\\Cases/Harlow' },
      { caseId: 4, title: 'Case 4', before: 'Z:\\Cases', after: '\\\\DS220\\Cases' },
    ]);
    expect((await foldersByTitle())['Case 1']).toBe('Z:\\Cases\\Okafor');

    // Applying gives the same paths the preview showed.
    await applyLocationChange('Z:\\Cases\\', '\\\\DS220\\Cases');
    const after = await foldersByTitle();
    for (const row of preview) expect(after[row.title]).toBe(row.after);
  });

  it('is empty when nothing matches', async () => {
    await addCases(['Z:\\CasesOld\\Smith']);
    expect(await previewLocationChange('Z:\\Cases', 'E:\\Work')).toEqual([]);
  });
});

describe('parentFolder', () => {
  it('gives the folder a case folder is in', () => {
    expect(parentFolder('Z:\\Cases\\Harlow')).toBe('Z:\\Cases');
    expect(parentFolder('Z:\\Cases\\Harlow\\')).toBe('Z:\\Cases');
    expect(parentFolder('Z:\\Harlow')).toBe('Z:\\');
    expect(parentFolder('\\\\DS220\\Cases\\Okafor background check')).toBe('\\\\DS220\\Cases');
    expect(parentFolder('\\\\DS220\\Cases')).toBeNull();
    expect(parentFolder('Harlow')).toBeNull();
  });
});
