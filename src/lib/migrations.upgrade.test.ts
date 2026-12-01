// The step from version 0.3 (schema level 11) to level 12: case types become
// the kind of matter with the old ones carried over as services, contacts
// gain categories and a website, service jobs a court date and extra fees,
// and the calendar's table is made again without its fixed list of kinds.
// Nothing an existing investigator has may be lost. Tried on a database
// built here, on the saved records files, and on generated practices of two
// sizes.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { describe, expect, it } from 'vitest';

import { fillPractice, type PracticeDatabase } from '../../scripts/make-large-records.mjs';
import { RECORDS_FOLDER } from '../../scripts/lib/records.mjs';
import { applyMigration, migrations } from './memoryDb';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
let engine: Promise<SqlJsStatic> | null = null;
const sqlJs = () => (engine ??= initSqlJs());

const step12 = () => {
  const found = migrations().find((m) => m.version === 12);
  if (!found) throw new Error('There is no migration 12.');
  return found.sql;
};

/** The step as the desktop runs it: one transaction, foreign keys on. */
const runStep12 = (db: Database) => applyMigration(db, step12());

function rows(db: Database, sql: string): unknown[][] {
  const [result] = db.exec(sql);
  return result?.values ?? [];
}

const value = (db: Database, sql: string) => rows(db, sql)[0]?.[0];

/** Every table's row count, sqlx's own record left out. */
function counts(db: Database): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name] of rows(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations' ORDER BY name")) {
    out[String(name)] = Number(value(db, `SELECT count(*) FROM "${String(name)}"`));
  }
  return out;
}

/** What must be exactly the same after the step: whole rows of the tables it touches, and every other table's count. */
function snapshot(db: Database) {
  return {
    counts: counts(db),
    events: rows(db, 'SELECT id, case_id, title, kind, event_date, start_time, end_time, location, notes, done_at, created_at FROM calendar_events ORDER BY id'),
    eventCounter: value(db, "SELECT seq FROM sqlite_sequence WHERE name = 'calendar_events'") ?? null,
    cases: rows(db, 'SELECT id, title, client, jurisdiction, folder_path, status, client_contact_id, due_date, summary, closed_at, created_at FROM cases ORDER BY id'),
    oldTypes: rows(db, 'SELECT id, case_type FROM cases ORDER BY id'),
    contacts: rows(db, 'SELECT id, kind, name, organisation_id, role, email, phone, address, notes, is_client, created_at, updated_at FROM contacts ORDER BY id'),
    jobs: rows(db, 'SELECT id, case_id, recipient_name, deadline, status, fee_cents, invoice_id FROM service_jobs ORDER BY id'),
    invoices: rows(db, 'SELECT id, number, status, total_cents, issued_text FROM invoices ORDER BY id'),
  };
}

const SERVICE_FOR: Record<string, string> = {
  subpoena_service: 'service_of_process',
  surveillance: 'surveillance',
  background: 'background_check',
};

/** An old type as the step reads it: any case, surrounding spaces ignored. */
const oldWork = (type: unknown) => String(type ?? '').trim().toLowerCase();

/** Checks everything the step promises, comparing the database before and after. */
function expectCarriedOver(before: ReturnType<typeof snapshot>, db: Database) {
  const after = snapshot(db);
  // Every table that was there keeps every row; the new ones are added.
  for (const [table, n] of Object.entries(before.counts)) expect(after.counts[table], `rows in ${table}`).toBe(n);
  expect(Object.keys(after.counts).filter((t) => !(t in before.counts)).sort()).toEqual(['case_services', 'contact_categories', 'service_job_fees']);
  // The calendar's rows, ids and id counter are unchanged.
  expect(after.events).toEqual(before.events);
  expect(after.eventCounter).toEqual(before.eventCounter);
  // Cases, contacts, jobs and invoices are untouched apart from the case type.
  expect(after.cases).toEqual(before.cases);
  expect(after.contacts).toEqual(before.contacts);
  expect(after.jobs).toEqual(before.jobs);
  expect(after.invoices).toEqual(before.invoices);
  // Every case's type is now "not set"; the old work types became services.
  expect(new Set(after.oldTypes.map(([, type]) => type))).toEqual(new Set(before.oldTypes.length > 0 ? ['not_set'] : []));
  const expected = before.oldTypes
    .filter(([, type]) => Object.hasOwn(SERVICE_FOR, oldWork(type)))
    .map(([id, type]) => [id, SERVICE_FOR[oldWork(type)]]);
  expect(rows(db, 'SELECT case_id, service FROM case_services ORDER BY case_id')).toEqual(expected);
  // New columns start empty.
  expect(value(db, "SELECT count(*) FROM contacts WHERE website <> ''")).toBe(0);
  expect(value(db, 'SELECT count(*) FROM service_jobs WHERE court_date IS NOT NULL')).toBe(0);
  // The calendar's index is there again, and foreign keys still hold.
  expect(rows(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'calendar_events' AND name NOT LIKE 'sqlite_%'")).toEqual([['calendar_events_date']]);
  expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([]);
  expect(rows(db, 'PRAGMA integrity_check')).toEqual([['ok']]);
}

/** A database at level 11, as version 0.3 left it. */
async function level11(): Promise<Database> {
  const SQL = await sqlJs();
  const db = new SQL.Database();
  db.exec('PRAGMA foreign_keys = ON;');
  for (const migration of migrations().filter((m) => m.version <= 11)) applyMigration(db, migration.sql);
  return db;
}

describe('the step to schema level 12', () => {
  it('carries a 0.3 practice across: types to services, every event with its id', async () => {
    const db = await level11();
    db.exec(`
      INSERT INTO cases (title, folder_path, case_type) VALUES
        ('General case', 'C:\\A', 'general'), ('Subpoena case', 'C:\\B', 'subpoena_service'),
        ('Surveillance case', 'C:\\C', 'surveillance'), ('Background case', 'C:\\D', 'background'),
        ('Other case', 'C:\\E', 'other'), ('Hand-written case', 'C:\\F', 'something else');
      INSERT INTO contacts (name, email) VALUES ('Dana Whitfield', 'dana@example.com');
      INSERT INTO service_jobs (case_id, recipient_name, fee_cents) VALUES (2, 'Marcus Delaney', 7500);
      INSERT INTO calendar_events (case_id, title, kind, event_date, start_time, location, notes, done_at) VALUES
        (1, 'Hearing', 'court_date', '2026-12-01', '09:00', 'Dept 12', 'Bring the file', NULL),
        (NULL, 'Renew the bond', 'reminder', '2026-11-01', NULL, '', '', '2026-11-01T10:00'),
        (3, 'Report due', 'deadline', '2026-12-05', NULL, '', '', NULL),
        (NULL, 'Lunch with Dana', 'event', '2026-12-02', '12:30', '', '', NULL),
        (NULL, 'Deleted later', 'event', '2026-12-03', NULL, '', '', NULL);
      DELETE FROM calendar_events WHERE id = 5;
    `);
    const before = snapshot(db);
    expect(before.eventCounter).toBe(5);
    runStep12(db);
    expectCarriedOver(before, db);

    // The id counter kept its place: an id once used is not given again.
    db.exec("INSERT INTO calendar_events (title, kind, event_date) VALUES ('Firm meeting', 'meeting', '2026-12-10')");
    expect(value(db, "SELECT id FROM calendar_events WHERE title = 'Firm meeting'")).toBe(6);
    // Any kind can be stored now; the list lives in the code.
    db.exec("INSERT INTO calendar_events (title, kind, event_date) VALUES ('Renew the license', 'license_renewal', '2027-03-31')");
    expect(value(db, "SELECT count(*) FROM calendar_events WHERE kind IN ('meeting', 'license_renewal')")).toBe(2);
    // An event still goes with its case.
    db.exec('DELETE FROM cases WHERE id = 3');
    expect(value(db, "SELECT count(*) FROM calendar_events WHERE title = 'Report due'")).toBe(0);
    // And so do the new rows.
    db.exec("INSERT INTO contact_categories (contact_id, category) VALUES (1, 'vendor')");
    db.exec("INSERT INTO service_job_fees (job_id, name, amount_cents) VALUES (1, 'Out of county', 2500)");
    db.exec('DELETE FROM cases WHERE id = 2');
    expect(value(db, 'SELECT count(*) FROM service_job_fees')).toBe(0);
    expect(value(db, 'SELECT count(*) FROM case_services WHERE case_id = 2')).toBe(0);
    db.exec('DELETE FROM contacts WHERE id = 1');
    expect(value(db, 'SELECT count(*) FROM contact_categories')).toBe(0);
    db.close();
  });

  it('works on a database with no events and no cases', async () => {
    const db = await level11();
    const before = snapshot(db);
    runStep12(db);
    expectCarriedOver(before, db);
    db.exec("INSERT INTO calendar_events (title, event_date) VALUES ('First', '2026-12-01')");
    expect(value(db, 'SELECT id FROM calendar_events')).toBe(1);
    db.close();
  });

  const saved = readdirSync(join(ROOT, RECORDS_FOLDER))
    .map((name) => /^records-(\d{4})\.db$/.exec(name))
    .filter((match): match is RegExpExecArray => match !== null && Number(match[1]) < 12)
    .map((match) => ({ level: Number(match[1]), name: match[0] }));

  it.each(saved)('carries the records file saved at level $level across', async ({ level, name }) => {
    const SQL = await sqlJs();
    const db = new SQL.Database(new Uint8Array(readFileSync(join(ROOT, RECORDS_FOLDER, name))));
    db.exec('PRAGMA foreign_keys = ON;');
    for (const migration of migrations().filter((m) => m.version > level && m.version < 12)) applyMigration(db, migration.sql);
    const before = snapshot(db);
    // The saved files have cases of the old types and calendar events.
    expect(before.events.length).toBeGreaterThan(0);
    expect(before.oldTypes.some(([, type]) => String(type) in SERVICE_FOR)).toBe(true);
    runStep12(db);
    expectCarriedOver(before, db);
    db.close();
  });

  it.each([
    { cases: 40, busyScale: 0.03 },
    { cases: 160, busyScale: 0.1 },
  ])('carries a generated 0.3 practice of $cases cases across', async ({ cases, busyScale }) => {
    const db = await level11();
    db.exec('BEGIN');
    fillPractice(practiceDatabase(db), { cases, busyScale, seed: 7, level: 11 });
    db.exec('COMMIT');
    const before = snapshot(db);
    expect(before.counts.cases).toBe(cases);
    expect(before.events.length).toBeGreaterThan(10);
    runStep12(db);
    expectCarriedOver(before, db);
    db.close();
  });
});

// A records file edited outside the app (a helper with a database browser,
// say) can hold what the app never writes. The step must not fail on it:
// sqlx would roll it back and try again at every start, so the app could
// never open those records.
describe('the step to schema level 12 on a file edited outside the app', () => {
  /** Runs `sql` with foreign keys off, as a database browser might. */
  function editOutside(db: Database, sql: string) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(sql);
    db.exec('PRAGMA foreign_keys = ON;');
  }

  it('the test migrator undoes a failed step, as the desktop does', async () => {
    const db = await level11();
    db.exec("INSERT INTO cases (title, folder_path) VALUES ('Kept', 'C:\\A')");
    expect(() => applyMigration(db, "UPDATE cases SET title = 'Changed'; INSERT INTO nowhere VALUES (1);")).toThrow();
    expect(value(db, 'SELECT title FROM cases')).toBe('Kept');
    // Foreign keys are on inside the step: an orphan is refused.
    expect(() => applyMigration(db, "INSERT INTO calendar_events (case_id, title, event_date) VALUES (99, 'x', '2026-12-01');")).toThrow(/FOREIGN KEY/);
    expect(value(db, 'SELECT count(*) FROM calendar_events')).toBe(0);
    db.close();
  });

  it('keeps an event whose case no longer exists, with no case', async () => {
    const db = await level11();
    db.exec(`
      INSERT INTO cases (title, folder_path) VALUES ('Kept case', 'C:\\A'), ('Deleted case', 'C:\\B');
      INSERT INTO calendar_events (case_id, title, kind, event_date, notes, done_at) VALUES
        (1, 'Hearing', 'court_date', '2026-12-01', 'Bring the file', NULL),
        (2, 'Interview', 'event', '2026-12-02', 'Second floor', '2026-12-02T15:00'),
        (NULL, 'Renew the bond', 'reminder', '2026-12-03', '', NULL);
    `);
    editOutside(db, 'DELETE FROM cases WHERE id = 2');
    expect(rows(db, 'PRAGMA foreign_key_check')).toHaveLength(1);
    const before = snapshot(db);

    runStep12(db);

    const after = snapshot(db);
    expect(after.counts).toEqual({ ...before.counts, case_services: 0, contact_categories: 0, service_job_fees: 0 });
    // Every event is there with its id and all it held; only the lost case is gone.
    expect(after.events).toEqual(before.events.map((event) => (event[0] === 2 ? [2, null, ...event.slice(2)] : event)));
    expect(after.eventCounter).toBe(3);
    expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([]);
    db.close();
  });

  it('carries each odd old case type across without failing', async () => {
    const db = await level11();
    const types = ['general', 'other', 'Other', 'Surveillance', ' background', 'SUBPOENA_SERVICE ', '', 'weird'];
    for (const [n, type] of types.entries()) {
      db.run('INSERT INTO cases (title, folder_path, case_type) VALUES (?, ?, ?)', [`Case ${n + 1}`, `C:\\${n}`, type]);
    }
    // Values a database browser could leave: a number and a blob.
    editOutside(db, "INSERT INTO cases (title, folder_path, case_type) VALUES ('Number', 'C:\\N', 7), ('Blob', 'C:\\X', x'00ff')");
    const before = snapshot(db);
    runStep12(db);
    expectCarriedOver(before, db);
    expect(rows(db, 'SELECT case_id, service FROM case_services ORDER BY case_id')).toEqual([
      [4, 'surveillance'],
      [5, 'background_check'],
      [6, 'service_of_process'],
    ]);
    db.close();
  });

  it('keeps every event of a file whose id counter row is missing', async () => {
    const db = await level11();
    db.exec(`
      INSERT INTO calendar_events (title, event_date) VALUES ('One', '2026-12-01'), ('Two', '2026-12-02');
      DELETE FROM sqlite_sequence WHERE name = 'calendar_events';
    `);
    const before = snapshot(db);
    expect(before.eventCounter).toBeNull();
    runStep12(db);
    expectCarriedOver(before, db);
    db.exec("INSERT INTO calendar_events (title, event_date) VALUES ('Three', '2026-12-03')");
    expect(value(db, "SELECT id FROM calendar_events WHERE title = 'Three'")).toBe(3);
    db.close();
  });

  it('keeps the counter of a file whose events were all deleted', async () => {
    const db = await level11();
    db.exec("INSERT INTO calendar_events (title, event_date) VALUES ('One', '2026-12-01'), ('Two', '2026-12-02'); DELETE FROM calendar_events;");
    const before = snapshot(db);
    expect(before.eventCounter).toBe(2);
    runStep12(db);
    expectCarriedOver(before, db);
    db.exec("INSERT INTO calendar_events (title, event_date) VALUES ('Three', '2026-12-03')");
    expect(value(db, 'SELECT id FROM calendar_events')).toBe(3);
    db.close();
  });

  it('never gives an id again when the counter was behind, or there were two', async () => {
    const db = await level11();
    db.exec("INSERT INTO calendar_events (title, event_date) VALUES ('One', '2026-12-01'), ('Two', '2026-12-02'), ('Three', '2026-12-03');");
    editOutside(db, "UPDATE sqlite_sequence SET seq = 1 WHERE name = 'calendar_events'; INSERT INTO sqlite_sequence (name, seq) VALUES ('calendar_events', 2);");
    runStep12(db);
    expect(rows(db, "SELECT seq FROM sqlite_sequence WHERE name = 'calendar_events'")).toEqual([[3]]);
    expect(value(db, 'SELECT count(*) FROM calendar_events')).toBe(3);
    db.close();
  });
});

/** sql.js behind the part of node:sqlite's interface the generator uses. */
function practiceDatabase(db: Database): PracticeDatabase {
  return {
    prepare: (sql) => ({
      run(...params) {
        db.run(sql, params as never);
        return { lastInsertRowid: Number(value(db, 'SELECT last_insert_rowid()')) };
      },
      get(...params) {
        const statement = db.prepare(sql);
        statement.bind(params as never);
        statement.step();
        const row = statement.getAsObject();
        statement.free();
        return row;
      },
    }),
  };
}
