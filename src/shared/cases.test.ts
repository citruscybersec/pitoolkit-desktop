import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../lib/db';
import { clearSessionLogForTests, sessionLogLines } from '../lib/log';
import { createTestDb } from '../test/db';
import {
  CaseSavedButNotReadError,
  caseFolderRefusal,
  countOpenTasks,
  createCase,
  findCaseByFolder,
  folderIsInside,
  getCase,
  listCases,
  subscribeToCaseChanges,
  updateCase,
} from './cases';
import { createContact } from './contacts';

// As if installed: the app's own folders are those of a Windows install.
vi.mock('../lib/folders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/folders')>();
  const installed = {
    program: 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit',
    data: ['C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop'],
    documents: 'C:\\Users\\Dana\\Documents',
  };
  return { ...actual, appFolderRefusal: async (folder: string) => actual.appFolderRefusalFor(folder, installed) };
});

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

describe('createCase', () => {
  it('needs only a title and a folder, and fills the rest with defaults', async () => {
    const created = await createCase({ title: '  Harlow v. Brennan  ', folderPath: 'Z:\\Cases\\Harlow' });
    expect(created).toMatchObject({
      id: 1,
      title: 'Harlow v. Brennan',
      folderPath: 'Z:\\Cases\\Harlow',
      client: '',
      jurisdiction: '',
      caseType: 'not_set',
      status: 'open',
      clientContactId: null,
      clientReference: '',
      jurisState: '',
      jurisCounty: '',
      jurisCourt: '',
      courtCaseNumber: '',
      dueDate: null,
      summary: '',
      closedAt: null,
    });
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('stores every optional field', async () => {
    const client = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation', isClient: true });
    const created = await createCase({
      title: 'Serve the manager',
      folderPath: 'Z:\\Cases\\Serve',
      caseType: 'civil',
      status: 'on_hold',
      clientContactId: client.id,
      clientReference: 'MP-1',
      jurisState: 'California',
      jurisCounty: 'Sacramento',
      jurisCourt: 'Superior Court',
      courtCaseNumber: '26CV1',
      dueDate: '2026-12-10',
      summary: 'Line one\n',
    });
    expect(await getCase(created.id)).toEqual(created);
    expect(created).toMatchObject({ clientContactId: client.id, dueDate: '2026-12-10', summary: 'Line one\n' });
  });

  it('refuses a case without a title or folder, in plain words', async () => {
    await expect(createCase({ title: '   ', folderPath: 'Z:\\A' })).rejects.toThrow('Enter a title for the case.');
    await expect(createCase({ title: 'A', folderPath: '' })).rejects.toThrow('Choose a folder for the case.');
    await expect(createCase({ title: 'A', folderPath: 'a', dueDate: '27/11/2026' })).rejects.toThrow(/due date/);
    await expect(
      createCase({ title: 'A', folderPath: 'a', status: 'archived' as never }),
    ).rejects.toThrow(/Unknown case status/);
    expect(await listCases()).toEqual([]);
  });

  it('refuses a client contact that does not exist', async () => {
    await expect(createCase({ title: 'A', folderPath: 'a', clientContactId: 42 })).rejects.toThrow(
      /FOREIGN KEY/,
    );
  });
});

describe('createCase when the new case cannot be read back', () => {
  it('throws an error that carries the id of the saved case', async () => {
    const select = vi.spyOn(db, 'select').mockRejectedValueOnce(new Error('database is locked'));
    const error = await createCase({ title: 'Harlow', folderPath: 'Z:\\Cases\\Harlow' }).catch((caught: unknown) => caught);
    select.mockRestore();

    expect(error).toBeInstanceOf(CaseSavedButNotReadError);
    expect((error as Error).message).toMatch(/saved but could not be read back/);
    const [saved] = await listCases();
    expect((error as CaseSavedButNotReadError).caseId).toBe(saved.id);
    expect(saved.title).toBe('Harlow');
  });
});

describe('updateCase', () => {
  it('changes only the given fields', async () => {
    const created = await createCase({ title: 'A', folderPath: 'a', courtCaseNumber: 'X1' });
    const updated = await updateCase(created.id, { status: 'closed', closedAt: '2026-11-27T16:30' });
    expect(updated).toEqual({ ...created, status: 'closed', closedAt: '2026-11-27T16:30' });
  });

  it('clears optional dates given as empty text', async () => {
    const created = await createCase({ title: 'A', folderPath: 'a', dueDate: '2026-12-01' });
    expect((await updateCase(created.id, { dueDate: '' })).dueDate).toBeNull();
  });

  it('refuses an empty title and a missing case', async () => {
    const created = await createCase({ title: 'A', folderPath: 'a' });
    await expect(updateCase(created.id, { title: '' })).rejects.toThrow('Enter a title for the case.');
    await expect(updateCase(999, { title: 'B' })).rejects.toThrow('This case no longer exists.');
    expect((await getCase(created.id))!.title).toBe('A');
  });

  it('tells listeners which case changed', async () => {
    const listener = vi.fn();
    const stop = subscribeToCaseChanges(listener);
    const created = await createCase({ title: 'A', folderPath: 'a' });
    await updateCase(created.id, { summary: 'Done' });
    stop();
    await updateCase(created.id, { summary: 'Again' });
    expect(listener.mock.calls).toEqual([[created.id], [created.id]]);
  });
});

describe('listCases', () => {
  beforeEach(async () => {
    const firm = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation' });
    await createCase({ title: 'Harlow v. Brennan', folderPath: 'a', clientContactId: firm.id, courtCaseNumber: '26CV004512' });
    await createCase({ title: 'Okafor background', folderPath: 'b', client: 'Dana Whitfield', status: 'on_hold' });
    await createCase({ title: '100% sure_thing', folderPath: 'c', status: 'closed' });
  });

  it('lists every case, newest first, when no filter is given', async () => {
    expect((await listCases()).map((c) => c.title)).toEqual(['100% sure_thing', 'Okafor background', 'Harlow v. Brennan']);
    expect(await listCases({ status: 'all' })).toHaveLength(3);
  });

  it('filters by status', async () => {
    expect((await listCases({ status: 'open' })).map((c) => c.title)).toEqual(['Harlow v. Brennan']);
    expect((await listCases({ status: 'on_hold' })).map((c) => c.title)).toEqual(['Okafor background']);
    expect((await listCases({ status: 'closed' })).map((c) => c.title)).toEqual(['100% sure_thing']);
  });

  it('searches title, free-text client, linked client and court case number, ignoring case', async () => {
    const titles = async (search: string) => (await listCases({ search })).map((c) => c.title);
    expect(await titles('harlow')).toEqual(['Harlow v. Brennan']);
    expect(await titles('WHITFIELD')).toEqual(['Okafor background']);
    expect(await titles('pierce')).toEqual(['Harlow v. Brennan']);
    expect(await titles('cv0045')).toEqual(['Harlow v. Brennan']);
    expect(await titles('   ')).toHaveLength(3);
    expect(await titles('nobody')).toEqual([]);
  });

  it('matches % and _ literally', async () => {
    expect((await listCases({ search: '%' })).map((c) => c.title)).toEqual(['100% sure_thing']);
    expect((await listCases({ search: 'e_t' })).map((c) => c.title)).toEqual(['100% sure_thing']);
  });

  it('combines search and status', async () => {
    expect(await listCases({ search: 'harlow', status: 'closed' })).toEqual([]);
  });

  it('reads a case written by test build 0.1.0', async () => {
    await db.execute("INSERT INTO cases (title, client, jurisdiction, folder_path) VALUES ('Old', 'A firm', 'Yolo', 'C:\\Old')");
    const [old] = await listCases({ search: 'old' });
    // The schema's own default is an old type: it reads as not set.
    expect(old).toMatchObject({ client: 'A firm', jurisdiction: 'Yolo', caseType: 'not_set', status: 'open', services: [] });
  });
});

describe('a folder belongs to one case', () => {
  it('finds the case that has a folder, open or closed, as Windows compares paths', async () => {
    const open = await createCase({ title: 'Harlow', folderPath: 'Z:\\Cases\\Harlow' });
    const closed = await createCase({ title: 'Okafor', folderPath: 'Z:\\Cases\\Okafor\\', status: 'closed', closedAt: '2024-03-15T00:00' });
    expect((await findCaseByFolder('z:/cases/harlow/'))?.id).toBe(open.id);
    expect((await findCaseByFolder('Z:\\Cases\\Okafor'))?.id).toBe(closed.id);
    expect(await findCaseByFolder('Z:\\Cases\\Harlow\\Photos')).toBeNull();
    // The case being edited is not a clash with itself.
    expect(await findCaseByFolder('Z:\\Cases\\Harlow', open.id)).toBeNull();
  });

  it('folderIsInside is true only for a folder below the other', () => {
    expect(folderIsInside('Z:\\Cases\\Harlow', 'Z:\\Cases')).toBe(true);
    expect(folderIsInside('z:/cases/harlow/photos', 'Z:\\Cases\\')).toBe(true);
    expect(folderIsInside('Z:\\Cases', 'Z:\\Cases')).toBe(false);
    expect(folderIsInside('Z:\\Cases2\\Harlow', 'Z:\\Cases')).toBe(false);
    expect(folderIsInside('Z:\\Cases', 'Z:\\Cases\\Harlow')).toBe(false);
    expect(folderIsInside('Z:\\Cases\\Harlow', '')).toBe(false);
  });

  it('refuses a folder another case has, and one that holds other cases\' folders', async () => {
    const harlow = await createCase({ title: 'Harlow', folderPath: 'Z:\\Cases\\Harlow' });
    expect(await caseFolderRefusal('Z:\\Cases\\HARLOW')).toMatch(/already linked to the case “Harlow”/);
    expect(await caseFolderRefusal('Z:\\Cases')).toMatch(/holds the folder of the case “Harlow”/);
    expect(await caseFolderRefusal('Z:\\')).toMatch(/holds the folder/);
    // Free folders: a sibling, and a subfolder of a case.
    expect(await caseFolderRefusal('Z:\\Cases\\Okafor')).toBeNull();
    expect(await caseFolderRefusal('Z:\\Cases\\Harlow\\Sub-matter')).toBeNull();
    // Changing a case's own folder to its parent is still refused only because of other cases.
    expect(await caseFolderRefusal('Z:\\Cases', { exceptCaseId: harlow.id })).toBeNull();
    expect(await caseFolderRefusal('Z:\\Cases\\Harlow', { exceptCaseId: harlow.id })).toBeNull();
  });

  it('refuses the place new case folders are created in, even while it is empty', async () => {
    expect(await caseFolderRefusal('D:\\Work\\Cases', { newCaseLocation: 'd:/work/cases/' })).toMatch(/new case folders are created in/);
    expect(await caseFolderRefusal('D:\\Work\\Cases\\One', { newCaseLocation: 'D:\\Work\\Cases' })).toBeNull();
    expect(await caseFolderRefusal('D:\\Work\\Cases', { newCaseLocation: null })).toBeNull();
  });
});

describe('the log', () => {
  it('records each case made, with its id and how, and never its title or folder', async () => {
    clearSessionLogForTests();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const first = await createCase({ title: 'Harlow v. Brennan', folderPath: 'Z:\\Cases\\Harlow' }, 'new_case');
    const second = await createCase(
      { title: 'Okafor', folderPath: '\\\\DS220\\Cases\\Okafor', status: 'closed', closedAt: '2024-03-15T00:00' },
      'existing_folder',
    );
    await createCase({ title: 'Quinn', folderPath: 'Z:\\Cases\\Quinn' }, 'intake');
    const lines = sessionLogLines().filter((line) => line.includes('Case created'));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain(`caseId=${first.id}`);
    expect(lines[0]).toContain('how=new_case');
    expect(lines[0]).toContain('on=Z:');
    expect(lines[1]).toContain(`caseId=${second.id}`);
    expect(lines[1]).toContain('how=existing_folder');
    expect(lines[1]).toContain('status=closed');
    expect(lines[2]).toContain('how=intake');
    const all = lines.join('\n');
    for (const secret of ['Harlow', 'Okafor', 'Quinn']) expect(all).not.toContain(secret);
    vi.restoreAllMocks();
  });
});

describe('a case folder is never one of the app’s own folders', () => {
  it('refuses the program folder and folders inside it, before anything else', async () => {
    expect(await caseFolderRefusal('C:\\Users\\Dana\\AppData\\Local\\PIToolkit\\Smith')).toMatch(/installed in/);
    expect(await caseFolderRefusal('c:/users/dana/appdata/local/pitoolkit/')).toMatch(/installed in/);
    expect(await caseFolderRefusal('C:\\Users\\Dana\\AppData\\Roaming\\com.pitoolkit.desktop')).toMatch(/its own records/);
    expect(await caseFolderRefusal('C:\\Users\\Dana\\AppData\\Local\\PIToolkit backups\\Smith')).toBeNull();
    expect(await caseFolderRefusal('C:\\Users\\Dana\\Documents\\Cases\\Smith')).toBeNull();
  });
});

describe('countOpenTasks', () => {
  it('counts only this case\'s tasks that are not done', async () => {
    const one = await createCase({ title: 'One', folderPath: 'Z:\\Cases\\One' });
    const two = await createCase({ title: 'Two', folderPath: 'Z:\\Cases\\Two' });
    expect(await countOpenTasks(one.id)).toBe(0);
    await db.execute(`INSERT INTO tasks (case_id, title) VALUES ($1, 'Call the clerk'), ($1, 'File the proof'), ($2, 'Other case')`, [one.id, two.id]);
    await db.execute(`INSERT INTO tasks (case_id, title, done_at) VALUES ($1, 'Done already', '2026-11-20T10:00')`, [one.id]);
    expect(await countOpenTasks(one.id)).toBe(2);
    expect(await countOpenTasks(two.id)).toBe(1);
  });
});

describe('case types and services provided', () => {
  it('starts a case as "not set" with no services, whatever the schema’s own default', async () => {
    const created = await createCase({ title: 'Plain', folderPath: 'Z:\\Plain' });
    expect(created).toMatchObject({ caseType: 'not_set', services: [] });
    const [{ stored }] = await db.select<{ stored: string }>('SELECT case_type AS stored FROM cases WHERE id = $1', [created.id]);
    expect(stored).toBe('not_set');
  });

  it('stores the type and services, each once, in the list’s order', async () => {
    const created = await createCase({
      title: 'Harlow',
      folderPath: 'Z:\\Harlow',
      caseType: 'insurance_defense',
      services: ['surveillance', 'service_of_process', 'surveillance'],
    });
    expect(created).toMatchObject({ caseType: 'insurance_defense', services: ['service_of_process', 'surveillance'] });
    expect((await getCase(created.id))?.services).toEqual(['service_of_process', 'surveillance']);
  });

  it('changes the services alone, adding and taking away, and keeps an id from a later version', async () => {
    const created = await createCase({ title: 'Harlow', folderPath: 'Z:\\Harlow', services: ['locate', 'other'] });
    await db.execute("INSERT INTO case_services (case_id, service) VALUES ($1, 'asset_search')", [created.id]);
    const heard: number[] = [];
    const stop = subscribeToCaseChanges((id) => heard.push(id));
    const updated = await updateCase(created.id, { services: ['records_retrieval', 'locate'] });
    stop();
    expect(updated.services).toEqual(['locate', 'records_retrieval']);
    expect(heard).toEqual([created.id]);
    const stored = await db.select<{ service: string }>('SELECT service FROM case_services WHERE case_id = $1 ORDER BY service', [created.id]);
    expect(stored.map((row) => row.service)).toEqual(['asset_search', 'locate', 'records_retrieval']);
    expect((await updateCase(created.id, { services: [] })).services).toEqual([]);
  });

  it('leaves the services alone when a change does not mention them', async () => {
    const created = await createCase({ title: 'Harlow', folderPath: 'Z:\\Harlow', services: ['locate'] });
    expect((await updateCase(created.id, { title: 'Harlow v. Brennan' })).services).toEqual(['locate']);
  });

  it('refuses an unknown type or service, and services for a case that is gone', async () => {
    await expect(createCase({ title: 'A', folderPath: 'Z:\\A', caseType: 'general' as never })).rejects.toThrow('Unknown case type "general".');
    await expect(createCase({ title: 'A', folderPath: 'Z:\\A', services: ['psychic' as never] })).rejects.toThrow('Unknown service "psychic".');
    await expect(updateCase(999, { services: ['locate'] })).rejects.toThrow('This case no longer exists.');
    const [{ n }] = await db.select<{ n: number }>('SELECT count(*) AS n FROM case_services');
    expect(n).toBe(0);
  });

  it('reads a type this version does not know as "not set"', async () => {
    const created = await createCase({ title: 'A', folderPath: 'Z:\\A' });
    await db.execute("UPDATE cases SET case_type = 'arbitration' WHERE id = $1", [created.id]);
    expect((await getCase(created.id))?.caseType).toBe('not_set');
  });

  it('filters the list by type and by service, in the database', async () => {
    const civil = await createCase({ title: 'Civil one', folderPath: 'Z:\\1', caseType: 'civil', services: ['service_of_process'] });
    const probate = await createCase({ title: 'Probate one', folderPath: 'Z:\\2', caseType: 'probate', services: ['locate', 'service_of_process'] });
    const unset = await createCase({ title: 'Unset one', folderPath: 'Z:\\3' });
    const odd = await createCase({ title: 'Odd one', folderPath: 'Z:\\4' });
    await db.execute("UPDATE cases SET case_type = 'general' WHERE id = $1", [odd.id]);
    const ids = async (filter: Parameters<typeof listCases>[0]) => (await listCases(filter)).map((record) => record.id);
    expect(await ids({ caseType: 'civil' })).toEqual([civil.id]);
    expect(await ids({ caseType: 'not_set' })).toEqual([odd.id, unset.id]);
    expect(await ids({ service: 'service_of_process' })).toEqual([probate.id, civil.id]);
    expect(await ids({ service: 'locate', caseType: 'probate' })).toEqual([probate.id]);
    expect(await ids({ service: 'locate', caseType: 'civil' })).toEqual([]);
    expect(await ids({ caseType: 'all', service: 'all' })).toHaveLength(4);
    await expect(listCases({ service: 'psychic' as never })).rejects.toThrow('Unknown service "psychic".');
  });
});
