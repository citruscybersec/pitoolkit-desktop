import { describe, expect, it } from 'vitest';

import { caseFilePath, type FileEntry } from '../../lib/files';
import {
  crumbs,
  DEFAULT_SORT,
  fileTypeLabel,
  folderAt,
  nameFromCaseFolder,
  nextSort,
  rememberedPlace,
  rememberPlace,
  sortEntries,
} from './browse';

const file = (name: string, size = 1, modifiedMs = 1): FileEntry => ({ name, size, modifiedMs, isDir: false });
const dir = (name: string, modifiedMs = 1): FileEntry => ({ name, size: 0, modifiedMs, isDir: true });
const names = (entries: FileEntry[]) => entries.map((entry) => entry.name);

describe('fileTypeLabel', () => {
  it('names folders and common kinds as File Explorer does', () => {
    expect(fileTypeLabel(dir('Photos'))).toBe('File folder');
    expect(fileTypeLabel(file('Complaint.PDF'))).toBe('PDF document');
    expect(fileTypeLabel(file('RE_ request.msg'))).toBe('Outlook email');
    expect(fileTypeLabel(file('IMG_2041.jpeg'))).toBe('JPEG image');
  });

  it('falls back to the extension, and to "File" when there is none worth showing', () => {
    expect(fileTypeLabel(file('notes.xyz'))).toBe('XYZ file');
    expect(fileTypeLabel(file('README'))).toBe('File');
    expect(fileTypeLabel(file('.hidden'))).toBe('File');
    expect(fileTypeLabel(file('odd.na me'))).toBe('File');
    expect(fileTypeLabel(file('trailing.'))).toBe('File');
  });

  it('a folder whose name looks like a file is still a folder', () => {
    expect(fileTypeLabel(dir('Scans.pdf'))).toBe('File folder');
  });
});

describe('nextSort', () => {
  it('reverses the column already sorted by', () => {
    expect(nextSort(DEFAULT_SORT, 'name')).toEqual({ key: 'name', descending: true });
    expect(nextSort({ key: 'name', descending: true }, 'name')).toEqual({ key: 'name', descending: false });
  });

  it('starts dates newest first and sizes largest first, names and types A to Z', () => {
    expect(nextSort(DEFAULT_SORT, 'modified')).toEqual({ key: 'modified', descending: true });
    expect(nextSort(DEFAULT_SORT, 'size')).toEqual({ key: 'size', descending: true });
    expect(nextSort(DEFAULT_SORT, 'type')).toEqual({ key: 'type', descending: false });
    expect(nextSort({ key: 'size', descending: true }, 'name')).toEqual({ key: 'name', descending: false });
  });
});

describe('sortEntries', () => {
  const entries = [
    file('img_10.jpg', 300, 50),
    dir('Zeta', 999),
    file('IMG_9.jpg', 500, 70),
    file('complaint.pdf', 100, 90),
    dir('alpha', 1),
    file('Brief.docx', 100, 10),
  ];

  it('by name: folders first, then files, ignoring case and with numbers in order', () => {
    expect(names(sortEntries(entries, DEFAULT_SORT))).toEqual(['alpha', 'Zeta', 'Brief.docx', 'complaint.pdf', 'IMG_9.jpg', 'img_10.jpg']);
  });

  it('reversed: the files reverse, the folders stay first and A to Z', () => {
    expect(names(sortEntries(entries, { key: 'name', descending: true }))).toEqual([
      'alpha',
      'Zeta',
      'img_10.jpg',
      'IMG_9.jpg',
      'complaint.pdf',
      'Brief.docx',
    ]);
  });

  it('by date modified, newest first', () => {
    expect(names(sortEntries(entries, { key: 'modified', descending: true })).slice(2)).toEqual([
      'complaint.pdf',
      'IMG_9.jpg',
      'img_10.jpg',
      'Brief.docx',
    ]);
  });

  it('by size, with equal sizes in name order whichever way the sort runs', () => {
    expect(names(sortEntries(entries, { key: 'size', descending: true })).slice(2)).toEqual([
      'IMG_9.jpg',
      'img_10.jpg',
      'Brief.docx',
      'complaint.pdf',
    ]);
    expect(names(sortEntries(entries, { key: 'size', descending: false })).slice(2)).toEqual([
      'Brief.docx',
      'complaint.pdf',
      'img_10.jpg',
      'IMG_9.jpg',
    ]);
  });

  it('by type groups the same kind together', () => {
    expect(names(sortEntries(entries, { key: 'type', descending: false })).slice(2)).toEqual([
      'IMG_9.jpg',
      'img_10.jpg',
      'complaint.pdf',
      'Brief.docx',
    ]);
  });

  it('does not change the list it was given', () => {
    const before = names(entries);
    sortEntries(entries, { key: 'size', descending: true });
    expect(names(entries)).toEqual(before);
    expect(sortEntries([], DEFAULT_SORT)).toEqual([]);
  });
});

describe('paths inside a case folder', () => {
  it('folderAt walks down from the case folder with its own separator', () => {
    expect(folderAt('Z:\\Cases\\Harlow', [])).toBe('Z:\\Cases\\Harlow');
    expect(folderAt('Z:\\Cases\\Harlow', ['Photos', 'Day 2'])).toBe('Z:\\Cases\\Harlow\\Photos\\Day 2');
    expect(folderAt('\\\\nas\\cases\\Harlow\\', ['Photos'])).toBe('\\\\nas\\cases\\Harlow\\Photos');
    expect(folderAt('/home/pi/cases/Harlow', ['Photos'])).toBe('/home/pi/cases/Harlow/Photos');
  });

  it('nameFromCaseFolder puts the subfolders in front, and joins back to the full path', () => {
    expect(nameFromCaseFolder('Z:\\Cases\\Harlow', [], 'a.msg')).toBe('a.msg');
    const relative = nameFromCaseFolder('Z:\\Cases\\Harlow', ['Court documents', 'Filed'], 'Complaint.pdf');
    expect(relative).toBe('Court documents\\Filed\\Complaint.pdf');
    expect(caseFilePath('Z:\\Cases\\Harlow', relative)).toBe(
      caseFilePath(folderAt('Z:\\Cases\\Harlow', ['Court documents', 'Filed']), 'Complaint.pdf'),
    );
    expect(nameFromCaseFolder('/home/pi/cases/Harlow', ['Photos'], 'a.jpg')).toBe('Photos/a.jpg');
  });

  it('crumbs start at the case folder and say how deep each one is', () => {
    expect(crumbs([])).toEqual([{ label: 'Case folder', depth: 0 }]);
    expect(crumbs(['Photos', 'Day 2'])).toEqual([
      { label: 'Case folder', depth: 0 },
      { label: 'Photos', depth: 1 },
      { label: 'Day 2', depth: 2 },
    ]);
  });
});

describe('the remembered place', () => {
  const folder = 'Z:\\Cases\\Harlow';

  it('is kept per case, as a copy, and forgotten at the top of the case folder', () => {
    expect(rememberedPlace(901, folder)).toEqual([]);
    const place = ['Photos', 'Day 2'];
    rememberPlace(901, folder, place);
    place.push('changed afterwards');
    expect(rememberedPlace(901, folder)).toEqual(['Photos', 'Day 2']);
    rememberedPlace(901, folder).push('changed by the reader');
    expect(rememberedPlace(901, folder)).toEqual(['Photos', 'Day 2']);
    expect(rememberedPlace(902, folder)).toEqual([]);
    rememberPlace(901, folder, []);
    expect(rememberedPlace(901, folder)).toEqual([]);
  });

  it('is forgotten when the case is pointed at another folder, whichever screen changed it', () => {
    rememberPlace(903, folder, ['Court documents']);
    expect(rememberedPlace(903, 'Z:\\Cases')).toEqual([]);
    expect(rememberedPlace(903, folder)).toEqual(['Court documents']);
  });
});
