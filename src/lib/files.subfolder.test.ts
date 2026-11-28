// Subfolders of a case folder, as the preview simulates them. The installed
// app's side is tested in crates/casefiles.

import { describe, expect, it } from 'vitest';

import {
  DEEP_LISTING_DEPTH,
  DEEP_LISTING_FILES,
  caseFilePath,
  createSubfolder,
  listCaseFiles,
  listCaseFilesDeep,
  readFile,
  registerPreviewFolder,
  saveDroppedFile,
} from './files';

const CASE = 'Z:\\Cases\\Subfolder test';

describe('subfolders in preview', () => {
  it('makes a folder inside a case folder, with a name made safe, and lists it there', async () => {
    registerPreviewFolder(CASE, [{ name: 'request.msg', size: 10 }]);
    const made = await createSubfolder(CASE, 'Photos: day 1');
    expect(made).toBe(`${CASE}\\Photos_ day 1`);
    const top = await listCaseFiles(CASE);
    expect(top.find((entry) => entry.name === 'Photos_ day 1')).toMatchObject({ isDir: true, size: 0 });
    expect(await listCaseFiles(made)).toEqual([]);
  });

  it('saves into the subfolder and not into the case folder', async () => {
    registerPreviewFolder(CASE);
    const sub = await createSubfolder(CASE, 'Court documents');
    const saved = await saveDroppedFile(sub, 'Complaint.pdf', new Uint8Array([1, 2, 3]));
    expect(saved.path).toBe(caseFilePath(sub, 'Complaint.pdf'));
    expect((await listCaseFiles(sub)).map((entry) => entry.name)).toEqual(['Complaint.pdf']);
    expect((await listCaseFiles(CASE)).map((entry) => entry.name)).toEqual(['Court documents']);
    // The path other screens build from the case folder reaches the same file.
    expect(Array.from(await readFile(caseFilePath(CASE, 'Court documents\\Complaint.pdf')))).toEqual([1, 2, 3]);
  });

  it('goes as deep as the PI likes', async () => {
    registerPreviewFolder(CASE);
    const one = await createSubfolder(CASE, 'Surveillance');
    const two = await createSubfolder(one, 'Day 2');
    expect(two).toBe(`${CASE}\\Surveillance\\Day 2`);
    expect((await listCaseFiles(one)).map((entry) => entry.name)).toEqual(['Day 2']);
  });

  it('never reuses a name, whatever its case, and needs a name', async () => {
    registerPreviewFolder(CASE, [{ name: 'Notes', size: 4 }]);
    await createSubfolder(CASE, 'Photos');
    await expect(createSubfolder(CASE, 'photos')).rejects.toThrow('already exists here');
    await expect(createSubfolder(CASE, 'Notes')).rejects.toThrow('already exists here');
    await expect(createSubfolder(CASE, '   ')).rejects.toThrow('Type a name');
    await expect(createSubfolder(CASE, '...')).rejects.toThrow('no letters or numbers');
    expect((await listCaseFiles(CASE)).filter((entry) => entry.isDir)).toHaveLength(1);
  });

  it('says so when the parent cannot be reached', async () => {
    await expect(createSubfolder('Z:\\Cases\\Not there', 'Photos')).rejects.toThrow('cannot be reached');
  });
});

describe('listCaseFilesDeep', () => {
  const DEEP = 'Z:\\Cases\\Deep listing';

  it('lists files in the case folder and its subfolders, named from the case folder', async () => {
    registerPreviewFolder(DEEP, [
      { name: 'request.msg', size: 10 },
      { name: 'Photos', size: 0, isDir: true },
      { name: 'Court documents', size: 0, isDir: true },
    ]);
    registerPreviewFolder(`${DEEP}\\Photos`, [
      { name: 'IMG_10.jpg', size: 3 },
      { name: 'IMG_9.jpg', size: 2 },
      { name: 'Day 2', size: 0, isDir: true },
    ]);
    registerPreviewFolder(`${DEEP}\\Photos\\Day 2`, [{ name: 'IMG_20.jpg', size: 4 }]);
    registerPreviewFolder(`${DEEP}\\Court documents`, [{ name: 'Complaint.pdf', size: 5 }]);

    const deep = await listCaseFilesDeep(DEEP);
    expect(deep.incomplete).toBe(false);
    expect(deep.files.map((file) => file.name)).toEqual([
      'request.msg',
      'Court documents\\Complaint.pdf',
      'Photos\\IMG_9.jpg',
      'Photos\\IMG_10.jpg',
      'Photos\\Day 2\\IMG_20.jpg',
    ]);
    expect(deep.files.every((file) => !file.isDir)).toBe(true);
    // Each name joins back to the file's full path.
    expect(caseFilePath(DEEP, deep.files[4].name)).toBe(`${DEEP}\\Photos\\Day 2\\IMG_20.jpg`);
    expect(deep.files[1].size).toBe(5);
  });

  it('leaves out a subfolder that cannot be read and says the listing is incomplete', async () => {
    // "Gone" is listed in the case folder but was never registered: an unreachable folder.
    registerPreviewFolder(DEEP, [
      { name: 'a.pdf', size: 1 },
      { name: 'Gone', size: 0, isDir: true },
    ]);
    const deep = await listCaseFilesDeep(DEEP);
    expect(deep.files.map((file) => file.name)).toEqual(['a.pdf']);
    expect(deep.incomplete).toBe(true);
  });

  it('throws when the case folder itself cannot be read', async () => {
    await expect(listCaseFilesDeep('Z:\\Cases\\Never registered')).rejects.toThrow('cannot be reached');
  });

  it('stops at the depth limit and says so', async () => {
    let path = DEEP;
    registerPreviewFolder(path, [{ name: 'Down', size: 0, isDir: true }]);
    for (let level = 1; level <= DEEP_LISTING_DEPTH + 2; level += 1) {
      path = `${path}\\Down`;
      registerPreviewFolder(path, [
        { name: `level-${level}.txt`, size: 1 },
        { name: 'Down', size: 0, isDir: true },
      ]);
    }
    registerPreviewFolder(`${path}\\Down`, []);
    const deep = await listCaseFilesDeep(DEEP);
    expect(deep.incomplete).toBe(true);
    expect(deep.files).toHaveLength(DEEP_LISTING_DEPTH);
    expect(deep.files[deep.files.length - 1].name.endsWith(`level-${DEEP_LISTING_DEPTH}.txt`)).toBe(true);
  });

  it('stops at the limit on files and says so', async () => {
    registerPreviewFolder(
      DEEP,
      Array.from({ length: DEEP_LISTING_FILES + 5 }, (_, n) => ({ name: `f${n}.txt`, size: 1 })),
    );
    const deep = await listCaseFilesDeep(DEEP);
    expect(deep.files).toHaveLength(DEEP_LISTING_FILES);
    expect(deep.incomplete).toBe(true);
  });
});
