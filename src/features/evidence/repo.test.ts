import { beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../lib/db';
import type { FileEntry } from '../../lib/files';
import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import {
  createEvidence,
  deleteEvidence,
  findMissingFiles,
  getEvidence,
  linkableFiles,
  linkFiles,
  listEvidence,
  listLinkedFiles,
  listSessionOptions,
  unlinkFile,
  updateEvidence,
  type EvidenceInput,
} from './repo';

let db: Db;
let caseId: number;

const input = (over: Partial<EvidenceInput> = {}): EvidenceInput => ({
  kind: 'photo',
  title: 'Front door',
  description: '',
  collectedAt: null,
  location: '',
  source: '',
  surveillanceSessionId: null,
  siteLighting: '',
  siteTraffic: '',
  siteMeasurements: '',
  ...over,
});

const entry = (name: string, isDir = false): FileEntry => ({ name, size: 10, modifiedMs: 0, isDir });

beforeEach(async () => {
  db = await createTestDb();
  caseId = (await createCase({ title: 'Harlow', folderPath: 'Z:\\Cases\\Harlow' })).id;
});

describe('creating and editing', () => {
  it('stores details exactly as entered', async () => {
    const item = await createEvidence(
      caseId,
      input({ title: '  Spaced  title ', description: 'Line 1\nLine 2  ', collectedAt: '2026-11-20T21:05', source: '@harlow_j' }),
    );
    expect(item).toMatchObject({
      caseId,
      title: '  Spaced  title ',
      description: 'Line 1\nLine 2  ',
      collectedAt: '2026-11-20T21:05',
      source: '@harlow_j',
      kind: 'photo',
    });
  });

  it('matches linked files inside subfolders, whichever slash was recorded', () => {
    const listing = [entry('a.jpg'), entry('Photos\\IMG_1.jpg'), entry('Photos', true)];
    expect([...findMissingFiles(['photos/img_1.jpg', 'Photos\\gone.jpg', 'A.JPG'], listing)]).toEqual(['Photos\\gone.jpg']);
    expect(linkableFiles(['Photos/IMG_1.jpg'], listing).map((file) => file.name)).toEqual(['a.jpg']);
  });

  it('refuses a blank title and never writes a row', async () => {
    await expect(createEvidence(caseId, input({ title: '   ' }))).rejects.toThrow(/title/);
    expect(await listEvidence(caseId)).toEqual([]);
  });

  it('refuses an unknown kind through the database check', async () => {
    await expect(createEvidence(caseId, input({ kind: 'bogus' as never }))).rejects.toThrow();
  });

  it('says so when editing an item that was deleted', async () => {
    const item = await createEvidence(caseId, input());
    await deleteEvidence(item.id);
    await expect(updateEvidence(item.id, input({ title: 'Changed' }))).rejects.toThrow(/no longer exists/);
  });

  it('keeps site survey fields when the kind is changed away and back', async () => {
    const survey = input({ kind: 'site_survey', siteLighting: 'One street lamp', siteTraffic: 'Heavy at 5pm', siteMeasurements: '12 ft' });
    const item = await createEvidence(caseId, survey);
    await updateEvidence(item.id, { ...survey, kind: 'photo' });
    expect(await getEvidence(item.id)).toMatchObject({ kind: 'photo', siteLighting: 'One street lamp', siteTraffic: 'Heavy at 5pm', siteMeasurements: '12 ft' });
    await updateEvidence(item.id, { ...survey, kind: 'site_survey' });
    expect(await getEvidence(item.id)).toMatchObject({ kind: 'site_survey', siteLighting: 'One street lamp', siteMeasurements: '12 ft' });
  });
});

describe('listing and the kind filter', () => {
  it('filters by kind, counts files, and only shows this case', async () => {
    const other = (await createCase({ title: 'Other', folderPath: 'Z:\\Cases\\Other' })).id;
    const a = await createEvidence(caseId, input({ kind: 'photo', title: 'A', collectedAt: '2026-11-01T10:00' }));
    await createEvidence(caseId, input({ kind: 'video', title: 'B', collectedAt: '2026-11-02T10:00' }));
    await createEvidence(other, input({ kind: 'photo', title: 'Elsewhere' }));
    await linkFiles(a.id, ['a.jpg', 'b.jpg']);

    expect((await listEvidence(caseId)).map((i) => i.title)).toEqual(['B', 'A']);
    const photos = await listEvidence(caseId, 'photo');
    expect(photos.map((i) => [i.title, i.fileCount])).toEqual([['A', 2]]);
    expect(await listEvidence(caseId, 'document')).toEqual([]);
  });

  it('lists items with no collected date last', async () => {
    await createEvidence(caseId, input({ title: 'Undated' }));
    await createEvidence(caseId, input({ title: 'Dated', collectedAt: '2020-01-01T00:00' }));
    expect((await listEvidence(caseId)).map((i) => i.title)).toEqual(['Dated', 'Undated']);
  });
});

describe('linking files', () => {
  it('links, lists in order, and unlinks only the pointer', async () => {
    const item = await createEvidence(caseId, input());
    const result = await linkFiles(item.id, ['b.jpg', 'a.jpg']);
    expect(result.linked).toEqual(['b.jpg', 'a.jpg']);
    expect(await listLinkedFiles(item.id)).toEqual(['b.jpg', 'a.jpg']);
    await unlinkFile(item.id, 'b.jpg');
    expect(await listLinkedFiles(item.id)).toEqual(['a.jpg']);
  });

  it('linking the same file twice keeps one link and reports it', async () => {
    const item = await createEvidence(caseId, input());
    await linkFiles(item.id, ['a.jpg']);
    const again = await linkFiles(item.id, ['a.jpg', 'a.jpg', 'b.jpg']);
    expect(again.alreadyLinked).toEqual(['a.jpg']);
    expect(again.linked).toEqual(['b.jpg']);
    expect(await listLinkedFiles(item.id)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('can link the same file to two items', async () => {
    const one = await createEvidence(caseId, input({ title: 'One' }));
    const two = await createEvidence(caseId, input({ title: 'Two' }));
    await linkFiles(one.id, ['shared.jpg']);
    await linkFiles(two.id, ['shared.jpg']);
    await unlinkFile(one.id, 'shared.jpg');
    expect(await listLinkedFiles(two.id)).toEqual(['shared.jpg']);
  });

  it('reports a link the database refuses, by name, without throwing', async () => {
    const result = await linkFiles(99999, ['a.jpg', 'b.jpg']);
    expect(result.linked).toEqual([]);
    expect(result.failed.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg']);
    expect(await db.select('SELECT * FROM evidence_files')).toEqual([]);
  });
});

describe('deleting an item', () => {
  it('removes its links and itself, and leaves other items alone', async () => {
    const one = await createEvidence(caseId, input({ title: 'One' }));
    const two = await createEvidence(caseId, input({ title: 'Two' }));
    await linkFiles(one.id, ['a.jpg']);
    await linkFiles(two.id, ['a.jpg']);
    await deleteEvidence(one.id);
    expect(await getEvidence(one.id)).toBeNull();
    expect(await listLinkedFiles(one.id)).toEqual([]);
    expect(await listLinkedFiles(two.id)).toEqual(['a.jpg']);
    const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM evidence_files');
    expect(rows[0].n).toBe(1);
  });
});

describe('surveillance sessions', () => {
  it('lists only this case’s sessions, newest first, and a deleted session unlinks the item', async () => {
    const other = (await createCase({ title: 'Other', folderPath: 'Z:\\Cases\\Other' })).id;
    for (const [c, date, subject] of [[caseId, '2026-11-01', 'Harlow'], [caseId, '2026-11-05', 'Brennan'], [other, '2026-11-09', 'Nope']] as const) {
      await db.execute('INSERT INTO surveillance_sessions (case_id, session_date, subject) VALUES ($1, $2, $3)', [c, date, subject]);
    }
    const options = await listSessionOptions(caseId);
    expect(options.map((o) => o.subject)).toEqual(['Brennan', 'Harlow']);

    const item = await createEvidence(caseId, input({ surveillanceSessionId: options[0].id }));
    expect(item.surveillanceSessionId).toBe(options[0].id);
    await db.execute('DELETE FROM surveillance_sessions WHERE id = $1', [options[0].id]);
    expect((await getEvidence(item.id))?.surveillanceSessionId).toBeNull();
  });
});

describe('comparing links with the folder listing', () => {
  it('flags linked files that are not in the folder, ignoring letter case', () => {
    const missing = findMissingFiles(['Photo.JPG', 'gone.pdf', 'Photo (2).jpg'], [entry('photo.jpg'), entry('Photo (2).jpg')]);
    expect([...missing]).toEqual(['gone.pdf']);
  });

  it('does not accept a sub-folder as the file, and an empty folder misses everything', () => {
    expect([...findMissingFiles(['a'], [entry('a', true)])]).toEqual(['a']);
    expect([...findMissingFiles(['a', 'b'], [])]).toEqual(['a', 'b']);
  });

  it('offers only unlinked files that are not folders', () => {
    const files = linkableFiles(['a.jpg'], [entry('A.jpg'), entry('b.jpg'), entry('sub', true)]);
    expect(files.map((f) => f.name)).toEqual(['b.jpg']);
  });
});
