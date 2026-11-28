import { describe, expect, it } from 'vitest';

import { appFolderKind, appFolderRefusalFor, pickerStartFor, type AppFolders } from './folders';

const installed: AppFolders = {
  program: 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit',
  data: [
    'C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop',
    'C:\\Users\\Dana\\AppData\\Local\\com.pitoolkit.desktop',
    'C:\\Users\\Dana\\AppData\\Local\\com.pitoolkit.desktop\\logs',
  ],
  documents: 'C:\\Users\\Dana\\Documents',
};

describe('appFolderRefusalFor', () => {
  it('refuses the program folder itself', () => {
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Local\\PIToolkit', installed)).toBe('program');
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Local\\PIToolkit', installed)).toMatch(
      /installed in.*updated or uninstalled.*Documents folder, or on the network drive/,
    );
  });

  it('refuses a folder inside the program folder, however deep', () => {
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Local\\PIToolkit\\Cases', installed)).toBe('program');
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Local\\PIToolkit\\Cases\\Smith v. Jones', installed)).toBe('program');
  });

  it('allows a sibling whose name only starts the same', () => {
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Local\\PIToolkit backups', installed)).toBeNull();
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Local\\PIToolkit2\\Cases', installed)).toBeNull();
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop-old', installed)).toBeNull();
  });

  it('ignores differences of capital letters', () => {
    expect(appFolderKind('c:\\users\\dana\\appdata\\local\\pitoolkit', installed)).toBe('program');
    expect(appFolderKind('C:\\USERS\\DANA\\APPDATA\\LOCAL\\PITOOLKIT\\CASES', installed)).toBe('program');
  });

  it('treats forward slashes as backslashes', () => {
    expect(appFolderKind('C:/Users/Dana/AppData/Local/PIToolkit', installed)).toBe('program');
    expect(appFolderKind('C:/Users/Dana/AppData/Local/PIToolkit/Exports', installed)).toBe('program');
  });

  it('ignores a trailing slash on either side', () => {
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Local\\PIToolkit\\', installed)).toBe('program');
    expect(appFolderKind('C:/Users/Dana/AppData/Local/PIToolkit/', installed)).toBe('program');
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Local\\PIToolkit', { ...installed, program: 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit\\' })).toBe('program');
  });

  it('refuses the data and log folders with their own reason', () => {
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop', installed)).toBe('data');
    expect(appFolderKind('C:\\Users\\Dana\\AppData\\Local\\com.pitoolkit.desktop\\logs', installed)).toBe('data');
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop\\Backups', installed)).toMatch(
      /keeps its own records and log/,
    );
  });

  it('allows ordinary places: Documents, the folder above the program, and the network drive', () => {
    expect(appFolderRefusalFor('C:\\Users\\Dana\\Documents\\Cases', installed)).toBeNull();
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Local', installed)).toBeNull();
    expect(appFolderRefusalFor('Z:\\Cases', installed)).toBeNull();
    expect(appFolderRefusalFor('\\\\DS220\\Cases\\Smith', installed)).toBeNull();
    expect(appFolderRefusalFor('', installed)).toBeNull();
  });

  it('refuses nothing when the app folders are not known (preview)', () => {
    expect(appFolderRefusalFor('C:\\Users\\Dana\\AppData\\Local\\PIToolkit', { program: null, data: [], documents: null })).toBeNull();
  });

  it('never refuses a whole drive or share because the program runs from its top', () => {
    expect(appFolderRefusalFor('D:\\Cases', { ...installed, program: 'D:\\' })).toBeNull();
    expect(appFolderRefusalFor('\\\\DS220\\Apps\\Cases', { ...installed, program: '\\\\DS220\\Apps' })).toBeNull();
    expect(appFolderRefusalFor('\\\\DS220\\Apps\\PIToolkit\\Cases', { ...installed, program: '\\\\DS220\\Apps\\PIToolkit' })).not.toBeNull();
  });
});

describe('pickerStartFor', () => {
  it('starts where it was asked to', () => {
    expect(pickerStartFor('Z:\\Cases', installed)).toBe('Z:\\Cases');
  });

  it('starts in Documents when there is no remembered place', () => {
    expect(pickerStartFor(undefined, installed)).toBe('C:\\Users\\Dana\\Documents');
    expect(pickerStartFor('  ', installed)).toBe('C:\\Users\\Dana\\Documents');
  });

  it('starts in Documents rather than in one of the app’s own folders', () => {
    expect(pickerStartFor('C:\\Users\\Dana\\AppData\\Local\\PIToolkit\\Cases', installed)).toBe('C:\\Users\\Dana\\Documents');
  });

  it('leaves the start to Windows when Documents is not known', () => {
    expect(pickerStartFor(undefined, { program: null, data: [], documents: null })).toBeUndefined();
  });
});
