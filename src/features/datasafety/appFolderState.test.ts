import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACKUP_FOLDER, DEFAULT_PARENT_FOLDER, setSetting } from '../../lib/settings';
import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { checkInAppFolders, describeInAppFolders, findInAppFolders } from './appFolderState';

const PROGRAM = 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit';
const DATA = 'C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop';
const folders = { program: PROGRAM, data: [DATA], documents: 'C:\\Users\\Dana\\Documents' };

vi.mock('../../lib/folders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/folders')>();
  return {
    ...actual,
    getAppFolders: async () => ({
      program: 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit',
      data: ['C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop'],
      documents: null,
    }),
  };
});

beforeEach(async () => {
  await createTestDb();
});

describe('findInAppFolders', () => {
  it('finds nothing when everything is in ordinary places', () => {
    expect(
      findInAppFolders(folders, { caseFolders: ['Z:\\Cases\\Harlow', `${PROGRAM} backups\\Smith`], newCaseLocation: 'Z:\\Cases', backupFolder: null }),
    ).toBeNull();
  });

  it('counts case folders and names the settings kept in the program folder', () => {
    const found = findInAppFolders(folders, {
      caseFolders: [`${PROGRAM}\\Harlow`, `${PROGRAM.toLowerCase()}/okafor/`, 'Z:\\Cases\\Jones'],
      newCaseLocation: PROGRAM,
      backupFolder: `${PROGRAM}\\Backups`,
    });
    expect(found).toEqual({ cases: 2, newCaseLocation: true, backupFolder: true, allInProgram: true });
    expect(describeInAppFolders(found!)).toBe('2 case folders, the folder new case folders are made in and the backup folder');
  });

  it('says when something is in the data folder rather than the program folder', () => {
    const found = findInAppFolders(folders, { caseFolders: [], newCaseLocation: null, backupFolder: `${DATA}\\Backups` });
    expect(found).toEqual({ cases: 0, newCaseLocation: false, backupFolder: true, allInProgram: false });
    expect(describeInAppFolders(found!)).toBe('the backup folder');
  });
});

describe('checkInAppFolders', () => {
  it('reads every case, closed ones too, and the two settings', async () => {
    expect(await checkInAppFolders()).toBeNull();
    await createCase({ title: 'Harlow', folderPath: `${PROGRAM}\\Harlow` });
    await createCase({ title: 'Okafor', folderPath: `${PROGRAM}\\Okafor`, status: 'closed', closedAt: '2026-01-02T00:00' });
    await setSetting(DEFAULT_PARENT_FOLDER, PROGRAM);
    await setSetting(BACKUP_FOLDER, 'Z:\\Backups');
    expect(await checkInAppFolders()).toEqual({
      found: { cases: 2, newCaseLocation: true, backupFolder: false, allInProgram: true },
      program: PROGRAM,
    });
  });
});
