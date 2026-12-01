import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../lib/db';
import * as files from '../../lib/files';
import { sessionLogLines } from '../../lib/log';
import { createTestDb } from '../../test/db';
import { csvText } from './csv';
import { createExportFolder, exportFolderName, runExport } from './engine';
import { seedRealisticData, type Seeded } from './fixtures';
import { ALL_KINDS, BILLING_KINDS, type ExportKind } from './kinds';
import type { Scope } from './repo';
import { asRecords, parseCsv } from './testing';

vi.mock('../../lib/files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/files')>();
  return { ...actual, saveDroppedFile: vi.fn(actual.saveDroppedFile) };
});

let db: Db;
let seeded: Seeded;

beforeEach(async () => {
  db = await createTestDb();
  seeded = await seedRealisticData(db);
  const actual = await vi.importActual<typeof import('../../lib/files')>('../../lib/files');
  vi.mocked(files.saveDroppedFile).mockReset().mockImplementation(actual.saveDroppedFile);
});

const kindNamed = (id: string): ExportKind => {
  const kind = ALL_KINDS.find((k) => k.id === id);
  if (!kind) throw new Error(`No kind ${id}`);
  return kind;
};

async function records(id: string, scope: Scope = {}): Promise<Record<string, string>[]> {
  const kind = kindNamed(id);
  return asRecords(parseCsv(csvText(kind.headings, await kind.read(scope))));
}

const NUMBER = /^-?\d+(\.\d+)?$/;

describe('the files and their columns', () => {
  it('has the seventeen files the brief lists, each with unique plain headings', () => {
    expect(ALL_KINDS.map((k) => k.fileName)).toEqual([
      'Cases.csv', 'Contacts.csv', 'People on cases.csv', 'Tasks.csv', 'Case emails.csv', 'Service jobs.csv',
      'Service attempts.csv', 'Surveillance sessions.csv', 'Surveillance entries.csv', 'Evidence.csv',
      'Evidence files.csv', 'Time entries.csv', 'Expenses.csv', 'Invoices.csv', 'Invoice lines.csv',
      'Client updates.csv', 'Calendar events.csv',
    ]);
    for (const kind of ALL_KINDS) {
      expect(new Set(kind.headings).size).toBe(kind.headings.length);
      expect(kind.headings.every((h) => /^[A-Z]/.test(h) && !h.includes('_'))).toBe(true);
    }
  });

  it('reads every kind with a row for every record, and every row as wide as its headings', async () => {
    const counts: Record<string, number> = {};
    for (const kind of ALL_KINDS) {
      const rows = parseCsv(csvText(kind.headings, await kind.read({})));
      expect(rows[0]).toEqual([...kind.headings]);
      expect(rows.every((row) => row.length === kind.headings.length)).toBe(true);
      counts[kind.id] = rows.length - 1;
    }
    expect(counts).toEqual({
      cases: 3, contacts: 3, people: 2, tasks: 2, emails: 1, 'service-jobs': 2, 'service-attempts': 3,
      'surveillance-sessions': 1, 'surveillance-entries': 2, evidence: 1, 'evidence-files': 1, 'time-entries': 6,
      expenses: 4, invoices: 4, 'invoice-lines': 2, 'client-updates': 2, 'calendar-events': 2,
    });
  });

  it('writes a case with its client, court and status, marking a closed case', async () => {
    const [open, closed, old] = await records('cases');
    expect(open).toMatchObject({
      'Case ID': String(seeded.openCase), 'Case title': 'Harlow v. Brennan Logistics', Status: 'Open',
      'Case type': 'Civil', 'Services provided': 'Service of process; Surveillance; later_kind',
      Client: 'Marlow & Pierce LLP', 'Client reference': 'MP-2026-118',
      State: 'California', County: 'Sacramento', Court: 'Superior Court', 'Court case number': '00123-26CV',
      'Due date': '2026-04-15', Closed: '',
    });
    expect(closed).toMatchObject({ 'Case type': 'Not set', 'Services provided': 'Background check', Status: 'Closed', Closed: '2026-02-20 16:30', Client: 'Dana Whitfield, Marlow & Pierce LLP' });
    // The older typed-text client and jurisdiction survive.
    expect(old).toMatchObject({
      Client: 'Dana Whitfield, Marlow & Pierce', 'Client (typed in older versions)': 'Dana Whitfield, Marlow & Pierce',
      'Jurisdiction (typed in older versions)': 'Placer County', 'Client contact ID': '',
    });
    expect(open['Created (UTC)']).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  });

  it('writes a contact’s website and categories, Client apart', async () => {
    const firm = (await records('contacts')).find((c) => c.Name === 'Marlow & Pierce LLP');
    expect(firm).toMatchObject({ Website: 'https://www.marlowpierce.example.com', Client: 'Yes', Categories: 'Vendor; Court' });
    expect((await records('contacts')).find((c) => c.Name === 'Dana Whitfield')).toMatchObject({ Website: '', Categories: '' });
  });

  it('keeps a job whose contact was deleted, and a job that was not served', async () => {
    const jobs = await records('service-jobs');
    const notServed = jobs.find((j) => j.Recipient === 'Pat Deleted');
    expect(notServed).toMatchObject({
      Status: 'Not served', 'Recipient contact ID': '', 'Recipient contact name': '', Fee: '0.00',
      'Outcome notes': 'Moved away; forwarding address unknown.',
    });
    const served = jobs.find((j) => j.Recipient === 'Zoë Müller');
    expect(served).toMatchObject({
      Status: 'Served', Served: '2026-03-05 18:20', Method: 'Personal service', Fee: '125.00',
      'Recipient contact name': 'Zoë Müller', 'Invoice number': 'INV-1001', 'Serve by': '2026-03-10',
      'Court date': '2026-04-02', 'Extra fees': 'Out of county 25.00; Rush 40.00', 'Fee with extra fees': '190.00',
    });
    const attempts = await records('service-attempts');
    expect(attempts.map((a) => a.Outcome)).toEqual(['No answer', 'Served', 'Not at address']);
    expect(attempts[2]).toMatchObject({ Recipient: 'Pat Deleted', Attempted: '2026-03-06 09:00' });
  });

  it('keeps people, updates and invoices that named a contact deleted later', async () => {
    const people = await records('people');
    expect(people.find((p) => p.Relationship === 'Subject')).toBeUndefined(); // the link went with the contact
    const updates = await records('client-updates');
    expect(updates.find((u) => u.Recipient === 'Pat Deleted')).toMatchObject({ 'Contact ID': '', 'Contact name': '', Method: 'Phone' });
    expect(updates.find((u) => u.Recipient === 'Dana Whitfield')).toMatchObject({ 'Contact name': 'Dana Whitfield', 'Next update due': '2026-03-13' });
  });

  it('writes amounts as plain numbers and durations in minutes and hours', async () => {
    const time = await records('time-entries');
    const mid = time.find((t) => t.Description.startsWith('Mid month'));
    expect(mid).toMatchObject({
      Date: '2026-03-15', Minutes: '20', Hours: '0.33', 'Hourly rate': '95.00', Amount: '31.67', Billable: 'Yes',
      'Invoice ID': '', 'Invoice number': '', Description: 'Mid month, "quoted", with comma',
    });
    expect(time.find((t) => t.Description === 'Closed case work')).toMatchObject({ Billable: 'No', Amount: '180.00', Hours: '2.00' });
    const onVoid = time.find((t) => t.Description === 'First day of March');
    expect(onVoid).toMatchObject({ 'Invoice number': 'INV-1002', 'Invoice status': 'Void', Amount: '142.50' });
    for (const row of time) {
      for (const heading of ['Minutes', 'Hours', 'Hourly rate', 'Amount']) expect(row[heading]).toMatch(NUMBER);
    }
  });

  it('writes invoices with billing\'s own total: worked out for a draft, stored for the rest, void marked', async () => {
    const invoices = await records('invoices');
    const byNumber = Object.fromEntries(invoices.map((i) => [i['Invoice number'], i]));
    // The draft has a 30-minute entry at $95 (47.50), a $30 expense and a -$25 discount line.
    expect(byNumber['INV-1004']).toMatchObject({ Status: 'Draft', Total: '52.50' });
    expect(byNumber['INV-1003']).toMatchObject({ Status: 'Sent', Total: '150.00' });
    expect(byNumber['INV-1001']).toMatchObject({ Status: 'Paid', Total: '300.00', Paid: '2026-03-20', 'Bill to': 'Marlow & Pierce LLP' });
    expect(byNumber['INV-1002']).toMatchObject({
      Status: 'Void', Total: '80.00', Voided: '2026-03-02 09:00', Notes: 'Wrong client, reissued',
      'Text as issued': 'INVOICE INV-1002\nTotal $80.00',
    });
  });

  it('writes a negative discount line as a number, and surveillance times as typed', async () => {
    const lines = await records('invoice-lines');
    expect(lines.map((l) => [l.Description, l.Amount])).toEqual([['Rush fee', '50.00'], ['Courtesy discount', '-25.00']]);
    const entries = await records('surveillance-entries');
    expect(entries.map((e) => e.Time)).toEqual(['2026-03-07 22:05', '2026-03-08 00:40']);
    expect(entries[1]).toMatchObject({ 'Session date': '2026-03-07', 'Case title': 'Harlow v. Brennan Logistics' });
    const sessions = await records('surveillance-sessions');
    expect(sessions[0]).toMatchObject({ Started: '2026-03-07 22:00', Ended: '2026-03-08 01:30' });
  });

  it('gives tasks and events with no case an empty case title', async () => {
    const tasks = await records('tasks');
    expect(tasks.find((t) => t.Task === 'Renew license')).toMatchObject({ 'Case ID': '', 'Case title': '', Done: 'No' });
    expect(tasks.find((t) => t.Task === 'Call the process server')).toMatchObject({ Done: 'Yes', Completed: '2026-03-01 10:15' });
    expect((await records('calendar-events')).find((e) => e.Event === 'Dentist')).toMatchObject({ 'Case title': '', Date: '2026-03-12' });
  });
});

describe('formula safety across every source', () => {
  it('protects text from an email subject, a note, a contact name and a file name', async () => {
    await db.execute(`UPDATE case_emails SET subject = '=HYPERLINK("http://evil.example","Open")', sender_name = '@SUM(1+1)'`, []);
    await db.execute(`UPDATE case_contacts SET notes = '-2+3+cmd|''/C calc''!A0' WHERE relationship = 'attorney'`, []);
    await db.execute(`UPDATE contacts SET name = '+1-555-0100' WHERE name = 'Dana Whitfield'`, []);
    await db.execute(`UPDATE evidence_files SET file_name = '=cmd.exe'`, []);
    await db.execute(`UPDATE tasks SET notes = char(9) || 'tab first' WHERE title = 'Call the process server'`, []);
    await db.execute(`UPDATE client_updates SET summary = char(13) || 'carriage return first' WHERE recipient = 'Dana Whitfield'`, []);

    expect((await records('emails'))[0]).toMatchObject({
      Subject: `'=HYPERLINK("http://evil.example","Open")`, 'Sender name': "'@SUM(1+1)",
    });
    expect((await records('people')).find((p) => p.Relationship === 'Attorney')?.Notes).toBe("'-2+3+cmd|'/C calc'!A0");
    expect((await records('people')).find((p) => p.Relationship === 'Attorney')?.['Contact name']).toBe("'+1-555-0100");
    expect((await records('contacts')).find((c) => c.Name.includes('555-0100'))?.Name).toBe("'+1-555-0100");
    expect((await records('evidence-files'))[0]['File name']).toBe("'=cmd.exe");
    expect((await records('tasks')).find((t) => t.Task === 'Call the process server')?.Notes).toBe("'\ttab first");
    expect((await records('client-updates')).find((u) => u.Recipient === 'Dana Whitfield')?.Summary).toBe("'\rcarriage return first");
  });

  it('leaves no text cell in any file that starts with a formula character', async () => {
    // Make every free-form text column in every table hostile (a column the schema restricts is skipped).
    const tables = ['cases', 'contacts', 'case_contacts', 'tasks', 'case_emails', 'service_jobs', 'service_attempts',
      'surveillance_sessions', 'surveillance_entries', 'evidence', 'evidence_files', 'time_entries', 'expenses',
      'invoices', 'invoice_lines', 'client_updates', 'calendar_events', 'case_services', 'contact_categories', 'service_job_fees'];
    let changed = 0;
    for (const table of tables) {
      const columns = await db.select<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('${table}')`, []);
      for (const column of columns.filter((c) => c.type === 'TEXT' && c.name !== 'created_at' && c.name !== 'updated_at' && c.name !== 'status')) {
        try {
          await db.execute(`UPDATE ${table} SET ${column.name} = '=1+1|' || ${column.name}`, []);
          changed += 1;
        } catch {
          // A CHECK rule or a UNIQUE rule refused it; that column cannot hold such text.
        }
      }
    }
    expect(changed).toBeGreaterThan(60);
    let apostrophes = 0;
    for (const kind of ALL_KINDS) {
      const rows = parseCsv(csvText(kind.headings, await kind.read({})));
      for (const row of rows.slice(1)) {
        for (const cell of row) {
          expect(/^[=+\-@\t\r]/.test(cell) && !NUMBER.test(cell)).toBe(false);
          if (cell.startsWith("'=1+1|")) apostrophes += 1;
        }
      }
    }
    expect(apostrophes).toBeGreaterThan(60);
  });

  it('keeps every number a number, including a negative one', async () => {
    const invoices = await records('invoices');
    for (const row of invoices) expect(row.Total).toMatch(NUMBER);
    await db.execute(`UPDATE invoice_lines SET description = '=SUM(A1)' WHERE amount_cents < 0`, []);
    const lines = await records('invoice-lines');
    expect(lines.find((l) => l.Amount === '-25.00')?.Description).toBe("'=SUM(A1)");
  });
});

describe('one case', () => {
  it('limits every kind to the chosen case', async () => {
    const scope = { caseId: seeded.closedCase };
    expect(await records('cases', scope)).toHaveLength(1);
    for (const kind of ALL_KINDS) {
      const rows = await records(kind.id, scope);
      for (const row of rows) {
        if ('Case ID' in row) expect(row['Case ID']).toBe(String(seeded.closedCase));
      }
    }
    expect((await records('time-entries', scope)).map((t) => t.Description)).toEqual(['Closed case work']);
    expect(await records('invoices', scope)).toEqual([]);
    expect(await records('service-jobs', scope)).toEqual([]);
    // Tasks and events that belong to no case are not part of a case.
    expect(await records('tasks', scope)).toEqual([]);
    expect(await records('calendar-events', scope)).toEqual([]);
  });

  it('includes the contacts the case refers to and no others', async () => {
    const forOpen = (await records('contacts', { caseId: seeded.openCase })).map((c) => c.Name).sort();
    expect(forOpen).toEqual(['Dana Whitfield', 'Marlow & Pierce LLP', 'Zoë Müller']);
    // The closed case's client is Dana, who is also an attorney on the other case; her firm is named in her row.
    const forClosed = await records('contacts', { caseId: seeded.closedCase });
    expect(forClosed.map((c) => c.Name)).toEqual(['Dana Whitfield']);
    expect(forClosed[0].Organization).toBe('Marlow & Pierce LLP');
  });

  it('includes a case\'s invoices, their lines and all of its billing', async () => {
    const scope = { caseId: seeded.openCase };
    expect((await records('invoices', scope)).map((i) => i['Invoice number'])).toEqual(['INV-1001', 'INV-1002', 'INV-1003', 'INV-1004']);
    expect(await records('invoice-lines', scope)).toHaveLength(2);
    expect(await records('time-entries', scope)).toHaveLength(5);
  });
});

describe('a billing date range', () => {
  const range = { from: '2026-03-01', to: '2026-03-31' };

  it('includes records exactly on each boundary and leaves out the day before and after', async () => {
    const time = (await records('time-entries', range)).map((t) => t.Date);
    expect(time).toEqual(['2026-03-01', '2026-03-10', '2026-03-15', '2026-03-31']);
    const expenses = (await records('expenses', range)).map((e) => e.Date);
    expect(expenses).toEqual(['2026-03-01', '2026-03-31']);
    // Invoices are chosen by issue date: 02-28 and 04-01 are out, 03-01 and 03-31 are in.
    expect((await records('invoices', range)).map((i) => i['Invoice number'])).toEqual(['INV-1002', 'INV-1003']);
    expect((await records('invoice-lines', range))).toEqual([]);
  });

  it('works for a single day and for a range that holds nothing', async () => {
    expect((await records('time-entries', { from: '2026-03-31', to: '2026-03-31' })).map((t) => t.Description)).toEqual(['Last day of March']);
    expect(await records('time-entries', { from: '2030-01-01', to: '2030-12-31' })).toEqual([]);
    expect(await records('invoices', { from: '2030-01-01', to: '2030-12-31' })).toEqual([]);
  });

  it('has time, expenses, service fees, invoices and invoice lines: everything an invoice is made of', () => {
    expect(BILLING_KINDS.map((k) => k.fileName)).toEqual([
      'Time entries.csv', 'Expenses.csv', 'Service fees.csv', 'Invoices.csv', 'Invoice lines.csv',
    ]);
  });

  it('lists service fees by the day served, with the invoice, and leaves out jobs with no fee', async () => {
    const kind = BILLING_KINDS.find((k) => k.id === 'service-fees')!;
    const read = async (scope: Scope) => asRecords(parseCsv(csvText(kind.headings, await kind.read(scope))));
    // The seeded job was served on 2026-03-05 for $125.00 and is on the paid invoice; the other job has no fee.
    const march = await read(range);
    expect(march).toHaveLength(1);
    expect(march[0]).toMatchObject({ Recipient: 'Zoë Müller', Date: '2026-03-05', Fee: '125.00', 'Job status': 'Served', 'Can be charged': 'Yes' });
    expect(march[0]['Invoice number']).toMatch(/^INV-/);
    expect(march[0]['Invoice status']).not.toBe('');
    expect(await read({ from: '2026-03-06', to: '2026-03-31' })).toEqual([]);
    expect(await read({ from: '2026-03-05', to: '2026-03-05' })).toHaveLength(1);
  });
});

async function savedFiles(folder: string) {
  const entries = await files.listCaseFiles(folder);
  return entries.map((e) => e.name).sort();
}

describe('running an export', () => {
  // The preview's folders live as long as the test file, so each test gets its own minute.
  let minute = 0;
  let now = new Date(2026, 10, 27, 14, 5);
  beforeEach(() => {
    minute += 1;
    now = new Date(2026, 10, 27, 14, minute);
  });

  it('names the folder with the date and minute, and the case title for one case', () => {
    expect(exportFolderName(new Date(2026, 10, 27, 14, 5))).toBe('PIToolkit export 2026-11-27 1405');
    expect(exportFolderName(new Date(2026, 0, 2, 3, 4), 'Harlow')).toBe('PIToolkit export 2026-01-02 0304 - Harlow');
  });

  it('writes every file and a README into a new folder, and counts the rows', async () => {
    const progress: string[] = [];
    const result = await runExport({
      parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'everything' }, appVersion: '9.9.9', now,
      onProgress: (p) => progress.push(`${p.done}/${p.total} ${p.fileName}`),
    });
    expect(result.complete).toBe(true);
    expect(result.folderPath).toMatch(/PIToolkit export 2026-11-27 14\d\d$/);
    expect(result.folderPath).toContain(exportFolderName(now));
    expect(result.files).toHaveLength(17);
    expect(result.files.every((f) => f.state === 'written')).toBe(true);
    expect(result.files.find((f) => f.fileName === 'Time entries.csv')?.rows).toBe(6);
    expect(result.files.find((f) => f.fileName === 'Evidence files.csv')?.rows).toBe(1);
    expect(await savedFiles(result.folderPath)).toEqual([...ALL_KINDS.map((k) => k.fileName), 'README.txt'].sort());
    expect(progress[0]).toBe('0/17 Cases.csv');
    expect(progress.length).toBeGreaterThan(17);

    // What was written is what the kind reads, byte for byte, behind the byte-order mark.
    const bytes = await files.readFile(`${result.folderPath}\\Invoices.csv`);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(parseCsv(new TextDecoder().decode(bytes))).toHaveLength(5);

    const readme = new TextDecoder().decode(await files.readFile(`${result.folderPath}\\README.txt`));
    expect(readme).toContain(`2026-11-27 14:${String(now.getMinutes()).padStart(2, '0')}`);
    expect(readme).toContain('version 9.9.9');
    expect(readme).toContain('Time entries.csv: 6 rows.');
    expect(readme).toContain('Evidence files.csv: 1 row.');
    expect(readme).toContain('not copied');

    const logged = sessionLogLines().filter((line) => line.includes('Export finished'));
    const rows = result.files.reduce((sum, f) => sum + (f.rows ?? 0), 0);
    expect(logged.at(-1)).toContain(`Export finished (kind=everything, files=17, rows=${rows}, complete=true)`);
  });

  it('writes the header row for a kind with no records', async () => {
    await db.execute('DELETE FROM calendar_events', []);
    const result = await runExport({ parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'everything' }, appVersion: '1', now });
    expect(result.files.find((f) => f.fileName === 'Calendar events.csv')).toMatchObject({ state: 'written', rows: 0 });
    const text = new TextDecoder().decode(await files.readFile(`${result.folderPath}\\Calendar events.csv`));
    expect(parseCsv(text)).toEqual([[...kindNamed('calendar-events').headings]]);
  });

  it('gives two exports in the same minute different folders and overwrites nothing', async () => {
    const logged = sessionLogLines().length;
    const a = await runExport({ parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'everything' }, appVersion: '1', now });
    const b = await runExport({ parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'everything' }, appVersion: '1', now });
    const c = await createExportFolder(files.PREVIEW_CASES_FOLDER, exportFolderName(now));
    expect(new Set([a.folderPath, b.folderPath, c]).size).toBe(3);
    expect(b.folderPath).toMatch(/ \(2\)$/);
    expect(c).toMatch(/ \(3\)$/);
    expect(await savedFiles(a.folderPath)).toHaveLength(18);
    expect(await savedFiles(b.folderPath)).toHaveLength(18);
    // Choosing a free name is not a failure, so nothing was logged as one.
    expect(sessionLogLines().slice(logged).filter((line) => line.includes('A file call failed'))).toEqual([]);
  });

  it('exports one case into a folder named for it, with only its records', async () => {
    const result = await runExport({
      parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'case', caseId: seeded.closedCase }, appVersion: '1', now,
    });
    expect(result.folderPath).toMatch(/14\d\d - Reyes asset search$/);
    expect(result.files.find((f) => f.fileName === 'Cases.csv')?.rows).toBe(1);
    expect(result.files.find((f) => f.fileName === 'Time entries.csv')?.rows).toBe(1);
    expect(result.files.find((f) => f.fileName === 'Invoices.csv')?.rows).toBe(0);
  });

  it('exports billing for a range as five files', async () => {
    const result = await runExport({
      parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'billing', from: '2026-03-01', to: '2026-03-31' }, appVersion: '1', now,
    });
    expect(result.files.map((f) => [f.fileName, f.rows])).toEqual([
      ['Time entries.csv', 4], ['Expenses.csv', 2], ['Service fees.csv', 1], ['Invoices.csv', 2], ['Invoice lines.csv', 0],
    ]);
    const readme = new TextDecoder().decode(await files.readFile(`${result.folderPath}\\README.txt`));
    expect(readme).toContain('Billing from 2026-03-01 to 2026-03-31, both days included');
  });

  it('refuses a case that has been deleted, and a folder that cannot be reached', async () => {
    await expect(
      runExport({ parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'case', caseId: 9999 }, appVersion: '1', now }),
    ).rejects.toThrow(/no longer exists/);
    await expect(
      runExport({ parentFolder: '\\\\DS220\\Offline', plan: { type: 'everything' }, appVersion: '1', now }),
    ).rejects.toThrow(/cannot be reached/);
  });

  it('says which files were written and which were not when a save fails part-way', async () => {
    const actual = await vi.importActual<typeof import('../../lib/files')>('../../lib/files');
    let calls = 0;
    vi.mocked(files.saveDroppedFile).mockImplementation(async (folder, name, bytes) => {
      calls += 1;
      if (calls === 4) throw new Error('The folder "X" cannot be reached. If it is on a network drive, check that the drive is connected.');
      return actual.saveDroppedFile(folder, name, bytes);
    });
    const result = await runExport({ parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'everything' }, appVersion: '1', now });
    expect(result.complete).toBe(false);
    expect(result.files.slice(0, 3).map((f) => f.state)).toEqual(['written', 'written', 'written']);
    expect(result.files[3]).toMatchObject({ fileName: 'Tasks.csv', state: 'failed' });
    expect(result.files[3].error).toMatch(/could not be saved.*cannot be reached/);
    expect(result.files.slice(4).every((f) => f.state === 'skipped')).toBe(true);
    expect(result.readme.state).toBe('skipped');
    // What was written stays.
    expect(await savedFiles(result.folderPath)).toEqual(['Cases.csv', 'Contacts.csv', 'People on cases.csv']);
  });

  it('carries on after one kind cannot be read, and says so in the result and the README', async () => {
    await db.execute('DROP TABLE client_updates', []);
    const result = await runExport({ parentFolder: files.PREVIEW_CASES_FOLDER, plan: { type: 'everything' }, appVersion: '1', now });
    expect(result.complete).toBe(false);
    expect(result.files.filter((f) => f.state === 'failed').map((f) => f.fileName)).toEqual(['Client updates.csv']);
    expect(result.files.filter((f) => f.state === 'written')).toHaveLength(16);
    expect(result.readme.state).toBe('written');
    const readme = new TextDecoder().decode(await files.readFile(`${result.folderPath}\\README.txt`));
    expect(readme).toContain('Client updates.csv: NOT WRITTEN');
  });
});
