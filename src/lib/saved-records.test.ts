// Records saved by earlier versions must still open with this code.
//
// Each file in src/test/fixtures/records/ is a real SQLite records file as
// the installed app of one version wrote it (`npm run fixture:records`),
// with a JSON file beside it saying what it holds. Here each is copied,
// brought up to the current schema by the same migration loop the tests'
// fresh databases use, and read back: every count and value in the JSON must
// still be there, and the screens' own reads must work on it. The Rust side
// (crates/dbfiles/tests/saved_records.rs) checks that the start-up check and
// the SQL plugin accept the same files.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { newestMigration, RECORDS_FOLDER, recordsFileNames } from '../../scripts/lib/records.mjs';
import { listInvoices, getCaseBillingTotals, getInvoice, getInvoiceDetail, getTimeEntry, listExpenses, listTimeEntries } from '../features/billing/repo';
import { listCalendarEvents } from '../features/calendar/repo';
import { listCaseContacts } from '../features/contacts/repo';
import { listEvidence, listLinkedFiles } from '../features/evidence/repo';
import { listCaseEmails } from '../features/intake/repo';
import { listAttempts, listJobsForCase } from '../features/service/repo';
import { loadBusiness } from '../features/settings/repo';
import { listEntries, listSessions } from '../features/surveillance/repo';
import { listTasks } from '../features/tasks/repo';
import { listUpdates } from '../features/updates/repo';
import { getCase, listCases } from '../shared/cases';
import { getContact } from '../shared/contacts';
import { createTestDb } from '../test/db';
import { openSavedRecords, type RecordsSummary } from '../test/records';
import { setDbForTests, type Db } from './db';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FOLDER = join(ROOT, RECORDS_FOLDER);

const saved = readdirSync(FOLDER)
  .map((name) => /^records-(\d{4})\.db$/.exec(name))
  .filter((match): match is RegExpExecArray => match !== null)
  .map((match) => ({ level: Number(match[1]), name: match[0] }))
  .sort((a, b) => a.level - b.level);

function summaryOf(level: number): RecordsSummary {
  return JSON.parse(readFileSync(join(FOLDER, recordsFileNames(level).json), 'utf8')) as RecordsSummary;
}

const schemaOf = async (db: Db) => {
  const rows = await db.select<{ name: string; sql: string }>(
    "SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations' ORDER BY name",
  );
  // Versions 1 and 2 were applied from the shell's inline copy, which is
  // laid out differently from the files; compare the SQL, not the spacing.
  const squash = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
  return rows.map((row) => [row.name, squash(row.sql)]);
};

afterEach(() => setDbForTests(null));

describe('saved records files', () => {
  it('include one for every schema level from 10 up to the one before the newest migration', () => {
    // A release that adds a migration saves a file at the new level
    // (docs/RELEASING.md), so the next migration is tested against it.
    const newest = newestMigration(ROOT);
    const levels = saved.map((file) => file.level);
    for (let level = 10; level < newest; level += 1) {
      expect(levels, `There is no saved records file for schema level ${level}. Check out the release that had it and run "npm run fixture:records" there, then copy the two files here.`).toContain(level);
    }
    expect(levels.every((level) => level <= newest), 'A saved records file is at a level above the newest migration.').toBe(true);
    for (const { level } of saved) {
      const summary = summaryOf(level);
      expect(summary.schemaVersion, `records-${level}.json describes a different schema level`).toBe(level);
    }
  });

  it('stay small', () => {
    for (const { name } of saved) {
      expect(readFileSync(join(FOLDER, name)).length).toBeLessThan(300 * 1024);
    }
  });
});

describe.each(saved)('the records file saved at schema level $level', ({ level, name }) => {
  const bytes = () => new Uint8Array(readFileSync(join(FOLDER, name)));
  const summary = summaryOf(level);

  it('is brought up to the current schema, the same as a new database', async () => {
    const { db, savedLevel } = await openSavedRecords(bytes());
    expect(savedLevel).toBe(level);
    const upgraded = await schemaOf(db);
    expect(upgraded).toEqual(await schemaOf(await createTestDb()));
  });

  it('still holds every record it was saved with', async () => {
    const { db } = await openSavedRecords(bytes());
    for (const [table, count] of Object.entries(summary.counts)) {
      const [{ n }] = await db.select<{ n: number }>(`SELECT count(*) AS n FROM "${table}"`);
      expect(n, `rows in ${table}`).toBe(count);
    }
  });

  it('still reads the same values through the screens\' code', async () => {
    await openSavedRecords(bytes());
    const { spot } = summary;

    const record = await getCase(spot.case.id);
    expect(record).toMatchObject({ title: spot.case.title, createdAt: spot.case.createdAt, dueDate: spot.case.dueDate, closedAt: spot.case.closedAt });

    const invoice = await getInvoice(spot.invoice.id);
    expect(invoice).toMatchObject({ number: spot.invoice.number, totalCents: spot.invoice.totalCents });

    expect((await getTimeEntry(spot.timeEntry.id))?.minutes).toBe(spot.timeEntry.minutes);
    expect((await getContact(spot.contact.id))?.name).toBe(spot.contact.name);
  });

  it('opens every case\'s tabs, the invoices, the calendar and the settings without an error', async () => {
    await openSavedRecords(bytes());
    const cases = await listCases();
    expect(cases.length).toBe(summary.counts.cases);
    for (const { id } of cases) {
      await listCaseContacts(id);
      await listTasks(id);
      await listCaseEmails(id);
      for (const job of await listJobsForCase(id)) await listAttempts(job.id);
      for (const session of await listSessions(id)) await listEntries(session.id);
      for (const item of await listEvidence(id)) await listLinkedFiles(item.id);
      await listTimeEntries(id);
      await listExpenses(id);
      await getCaseBillingTotals(id);
      await listUpdates(id);
    }
    const invoices = await listInvoices();
    expect(invoices.length).toBe(summary.counts.invoices);
    for (const { id } of invoices) expect(await getInvoiceDetail(id)).not.toBeNull();
    await listCalendarEvents('2000-01-01', '2099-12-31');
    await loadBusiness();
  });

  it('is not changed by being opened', async () => {
    const original = bytes();
    const copy = new Uint8Array(original);
    const { db } = await openSavedRecords(copy);
    await db.execute("UPDATE cases SET summary = 'Changed in the copy' WHERE id = $1", [summary.spot.case.id]);
    expect(copy).toEqual(original);
  });
});
