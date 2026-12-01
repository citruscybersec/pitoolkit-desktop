// Saved records files: real SQLite files as an earlier version of the app
// wrote them, kept in src/test/fixtures/records/ so the tests can prove that
// the current code still opens them.
//
// `makeRecordsFile` builds one the way the installed app does (the desktop
// shell's migrations, recorded in `_sqlx_migrations` as sqlx records them),
// fills it with the preview's demo data plus a row or more in every table it
// leaves empty, and exports the bytes. `scripts/make-records-fixture.mjs`
// writes them to disk.
//
// `openSavedRecords` reads such a file with sql.js (it loads a database from
// bytes, so no native module is needed) and brings it up to the current
// schema with the same loop `createTestDb()` uses (`createMemoryDb` in
// src/lib/memoryDb.ts), skipping the migrations the file already has.

import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';

import { setDbForTests, type Db } from '../lib/db';
import { seedDemoData } from '../lib/demo';
import { createMemoryDb, migrations } from '../lib/memoryDb';
import { BUSINESS_EMAIL, BUSINESS_NAME, DEFAULT_HOURLY_RATE_CENTS, INVESTIGATOR_NAME, SERVICE_EXTRA_FEES, setSetting } from '../lib/settings';
import { desktopMigrations, sqlxChecksum } from './desktopMigrations';

let engine: Promise<SqlJsStatic> | null = null;
const sqlJs = () => (engine ??= initSqlJs());

/** The table sqlx keeps its record of applied migrations in, exactly as sqlx 0.8 creates it. */
export const SQLX_MIGRATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS _sqlx_migrations (
    version BIGINT PRIMARY KEY,
    description TEXT NOT NULL,
    installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    success BOOLEAN NOT NULL,
    checksum BLOB NOT NULL,
    execution_time BIGINT NOT NULL
);
`;

/** The highest migration a records file has finished, from `_sqlx_migrations`. */
export function schemaLevel(database: Database): number {
  const [result] = database.exec('SELECT max(version) FROM _sqlx_migrations WHERE success = 1');
  const level = Number(result?.values[0]?.[0] ?? 0);
  if (!Number.isInteger(level) || level < 1) throw new Error('The records file has no finished migrations in _sqlx_migrations.');
  return level;
}

/**
 * `database` as a `Db`, after running every migration in `migrations/` above
 * the level it is at. Uses `createMemoryDb` itself, handed this database in
 * place of a new one, so the upgrade runs the very code the tests' fresh
 * databases are made with.
 */
function upgradeAndWrap(SQL: SqlJsStatic, database: Database): { db: Db; level: number } {
  const level = schemaLevel(database);
  const alreadyApplied = new Set(migrations().filter((m) => m.version <= level).map((m) => m.sql));
  const exec = database.exec.bind(database);
  database.exec = ((sql: string, params?: Parameters<Database['exec']>[1]) =>
    alreadyApplied.has(sql) ? [] : exec(sql, params)) as Database['exec'];
  // A constructor that returns an object hands back that object.
  const handOver = { ...SQL, Database: function SavedDatabase() { return database; } } as unknown as SqlJsStatic;
  try {
    return { db: createMemoryDb(handOver), level };
  } finally {
    // Back to the prototype's exec.
    delete (database as { exec?: unknown }).exec;
  }
}

/**
 * Opens a copy of a saved records file in memory, brings it up to the
 * current schema, and makes `getDb()` return it. The bytes passed in are not
 * changed. Returns the level the file was saved at.
 */
export async function openSavedRecords(bytes: Uint8Array): Promise<{ db: Db; savedLevel: number }> {
  const SQL = await sqlJs();
  const database = new SQL.Database(new Uint8Array(bytes));
  const { db, level } = upgradeAndWrap(SQL, database);
  setDbForTests(db);
  return { db, savedLevel: level };
}

// ---------------------------------------------------------------------------
// Making a saved file

export interface RecordsSummary {
  schemaVersion: number;
  appVersion: string;
  /** Rows in every table, `_sqlx_migrations` left out. */
  counts: Record<string, number>;
  spot: {
    case: { id: number; title: string; createdAt: string; dueDate: string | null; closedAt: string | null };
    invoice: { id: number; number: string; totalCents: number };
    timeEntry: { id: number; minutes: number };
    contact: { id: number; name: string };
  };
}

/**
 * A new records file as the installed app of this version would write it,
 * with sample data in every table. Every name in it is made up.
 */
export async function makeRecordsFile(appVersion: string): Promise<{ bytes: Uint8Array; summary: RecordsSummary }> {
  const SQL = await sqlJs();
  const database = new SQL.Database();
  database.exec('PRAGMA foreign_keys = ON;');
  database.exec(SQLX_MIGRATIONS_TABLE);
  for (const migration of desktopMigrations()) {
    database.exec(migration.sql);
    database.run('INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) VALUES (?, ?, TRUE, ?, ?)', [
      migration.version,
      migration.description,
      await sqlxChecksum(migration.sql),
      1_000_000 + migration.version * 37_000,
    ]);
  }
  const { db } = upgradeAndWrap(SQL, database);
  setDbForTests(db);
  try {
    await seedDemoData(db);
    await seedEveryOtherTable(db);
    const summary = await describeRecords(db, appVersion);
    database.exec('VACUUM');
    return { bytes: database.export(), summary };
  } finally {
    setDbForTests(null);
    database.close();
  }
}

/** Row counts and a few values, read with plain SQL, as the JSON beside a saved file records them. */
export async function describeRecords(db: Db, appVersion: string): Promise<RecordsSummary> {
  const [{ level }] = await db.select<{ level: number }>('SELECT max(version) AS level FROM _sqlx_migrations WHERE success = 1');
  const tables = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations' ORDER BY name",
  );
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    // `name` comes from sqlite_master, never from input.
    const [{ n }] = await db.select<{ n: number }>(`SELECT count(*) AS n FROM "${name}"`);
    counts[name] = n;
    if (n === 0) throw new Error(`The sample data leaves the table "${name}" empty. Add a row for it in src/test/records.ts.`);
  }
  const one = async <T>(sql: string): Promise<T> => {
    const rows = await db.select<T>(sql);
    if (rows.length !== 1) throw new Error(`Expected one row from "${sql}".`);
    return rows[0];
  };
  return {
    schemaVersion: level,
    appVersion,
    counts,
    spot: {
      case: await one(
        "SELECT id, title, created_at AS createdAt, due_date AS dueDate, closed_at AS closedAt FROM cases WHERE status = 'closed' ORDER BY id LIMIT 1",
      ),
      invoice: await one("SELECT id, number, total_cents AS totalCents FROM invoices WHERE status = 'sent' ORDER BY id LIMIT 1"),
      timeEntry: await one('SELECT id, minutes FROM time_entries ORDER BY minutes DESC, id LIMIT 1'),
      contact: await one("SELECT id, name FROM contacts WHERE kind = 'person' ORDER BY id LIMIT 1"),
    },
  };
}

/**
 * Rows for every table the demo data leaves empty, written with plain SQL
 * the way the app's screens would leave them. Ids follow on from the demo
 * data: contacts 1 (a firm), 2 (its attorney) and 3 (a records office), cases 1 and 2.
 */
async function seedEveryOtherTable(db: Db): Promise<void> {
  const run = (sql: string, params: unknown[] = []) => db.execute(sql, params);

  await setSetting(BUSINESS_NAME, 'Fernhill Investigations');
  await setSetting(INVESTIGATOR_NAME, 'Robin Achterberg');
  await setSetting(BUSINESS_EMAIL, 'robin@fernhill.example.com');
  await setSetting(DEFAULT_HOURLY_RATE_CENTS, '9000');

  // Contacts 4 and 5 (the demo data has 1 to 3).
  await run(
    "INSERT INTO contacts (kind, name, address, notes) VALUES ('person', $1, $2, $3)",
    ['Marcus Delaney', '48 Orchard Lane, Elk Grove, CA 95624', 'Former warehouse manager.'],
  );
  await run(
    "INSERT INTO contacts (kind, name, email, phone) VALUES ('person', $1, $2, $3)",
    ['Priya Natarajan', 'priya.natarajan@example.com', '(916) 555-0193'],
  );
  await run("INSERT INTO case_contacts (case_id, contact_id, relationship) VALUES (1, 4, 'subject')");
  await run("INSERT INTO case_contacts (case_id, contact_id, relationship, notes) VALUES (1, 5, 'witness', $1)", ['Saw the delivery.']);

  // Case 3: closed, with a due date and a closing time.
  await run(
    `INSERT INTO cases (title, folder_path, case_type, status, client_contact_id, client_reference, juris_state,
       juris_county, due_date, summary, closed_at)
     VALUES ($1, $2, 'insurance_defense', 'closed', 1, $3, 'California', 'Sacramento', '2026-02-13', $4, '2026-02-20T16:45')`,
    ['Lindqvist injury claim', 'C:\\Cases\\Lindqvist injury claim', 'MP-2026-044', 'Two days of activity checks on the claimant.'],
  );
  await run("INSERT INTO case_services (case_id, service) VALUES (3, 'surveillance')");
  await run("INSERT INTO contact_categories (contact_id, category) VALUES (4, 'subject')");
  await run("UPDATE contacts SET website = 'https://www.marlowpierce.example.com' WHERE id = 1");

  await run("INSERT INTO tasks (case_id, title, due_date) VALUES (1, $1, '2026-03-12')", ['Confirm the service address']);
  await run(
    "INSERT INTO tasks (case_id, title, notes, due_date, done_at) VALUES (3, $1, $2, '2026-02-18', '2026-02-18T11:05')",
    ['Write the surveillance report', 'Sent to the attorney.'],
  );
  await run('INSERT INTO tasks (title) VALUES ($1)', ['Renew the licence']);

  await run(
    `INSERT INTO case_emails (case_id, file_name, subject, sender_name, sender_email, sent_at, is_intake)
     VALUES (1, $1, $2, 'Dana Whitfield', 'dwhitfield@marlowpierce.example', '2026-03-02T09:14', 1)`,
    ['RE_ Harlow subpoena request.msg', 'Harlow subpoena request'],
  );
  await run(
    `INSERT INTO case_emails (case_id, file_name, subject, sender_name, sender_email, sent_at)
     VALUES (3, $1, $2, 'Dana Whitfield', 'dwhitfield@marlowpierce.example', '2026-02-09T15:30')`,
    ['Court documents\\Lindqvist scheduling.eml', 'Lindqvist scheduling'],
  );

  // Surveillance session 1 on case 3, with three entries.
  await run(
    `INSERT INTO surveillance_sessions (case_id, session_date, started_at, ended_at, subject, location, investigator, conditions, summary)
     VALUES (3, '2026-02-10', '2026-02-10T06:30', '2026-02-10T14:00', $1, $2, 'Robin Achterberg', $3, $4)`,
    ['Erik Lindqvist', '2200 block of Fair Oaks Blvd', 'Clear, cold', 'Subject carried groceries and mowed the lawn.'],
  );
  for (const [at, observation] of [
    ['2026-02-10T07:12', 'Subject left the house and walked to the car.'],
    ['2026-02-10T09:40', 'Subject carried four grocery bags into the house.'],
    ['2026-02-10T12:05', 'Subject mowed the front lawn for 25 minutes.'],
  ]) {
    await run('INSERT INTO surveillance_entries (session_id, occurred_at, observation, location) VALUES (1, $1, $2, $3)', [
      at,
      observation,
      'Front of the house',
    ]);
  }

  // Evidence 1 (from the session) and 2 (a site survey), with linked files.
  await run(
    `INSERT INTO evidence (case_id, kind, title, description, collected_at, location, surveillance_session_id)
     VALUES (3, 'video', $1, $2, '2026-02-10T12:05', $3, 1)`,
    ['Lawn mowing video', 'Handheld video from the car.', 'Fair Oaks Blvd'],
  );
  await run(
    `INSERT INTO evidence (case_id, kind, title, collected_at, location, site_lighting, site_traffic, site_measurements)
     VALUES (1, 'site_survey', $1, '2026-03-04T10:00', $2, $3, $4, $5)`,
    ['Loading dock survey', 'Brennan Logistics dock 3', 'Two flood lights', 'Light', 'Dock door 12 ft wide'],
  );
  await run('INSERT INTO evidence_files (evidence_id, file_name) VALUES (1, $1)', ['Surveillance photos\\Loading dock.mp4']);
  await run('INSERT INTO evidence_files (evidence_id, file_name) VALUES (2, $1)', ['Surveillance photos\\IMG_2041.jpg']);

  // Service on case 1: job 1 served after three attempts, job 2 still open.
  await run(
    `INSERT INTO service_jobs (case_id, recipient_name, recipient_contact_id, documents, service_address, deadline, status,
       served_at, served_to, served_method, served_address, served_description, fee_cents)
     VALUES (1, 'Marcus Delaney', 4, $1, $2, '2026-03-14', 'served', '2026-03-06T18:20', 'Marcus Delaney', 'personal', $2, $3, 7500)`,
    ['Deposition subpoena', '48 Orchard Lane, Elk Grove, CA 95624', 'Man, about 50, grey beard'],
  );
  await run(
    "INSERT INTO service_jobs (case_id, recipient_name, documents, service_address, deadline) VALUES (1, $1, $2, $3, '2026-03-20')",
    ['Records custodian, Brennan Logistics', 'Subpoena for records', '900 Industrial Way, Sacramento, CA 95815'],
  );
  await run("UPDATE service_jobs SET court_date = '2026-04-02' WHERE id = 2");
  await run("INSERT INTO service_job_fees (job_id, name, amount_cents, sort_order) VALUES (2, 'Out of county', 2500, 1)");
  await setSetting(SERVICE_EXTRA_FEES, JSON.stringify([{ name: 'Out of county', amountCents: 2500 }]));
  for (const [at, outcome] of [
    ['2026-03-04T08:10', 'no_answer'],
    ['2026-03-05T19:45', 'not_at_address'],
    ['2026-03-06T18:20', 'served'],
  ]) {
    await run('INSERT INTO service_attempts (job_id, attempted_at, address, outcome) VALUES (1, $1, $2, $3)', [
      at,
      '48 Orchard Lane, Elk Grove, CA 95624',
      outcome,
    ]);
  }

  // Invoice 1: sent, on case 1, with two time entries, an expense, the
  // service fee and a line of its own. Invoice 2: paid, on case 3.
  const sentText = 'Invoice INV-1001\nFernhill Investigations\nBill to: Marlow & Pierce LLP\nTotal: $317.00';
  await run(
    `INSERT INTO invoices (case_id, number, issue_date, due_date, status, bill_to_contact_id, bill_to_name, total_cents, issued_text)
     VALUES (1, 'INV-1001', '2026-03-07', '2026-04-06', 'sent', 1, 'Marlow & Pierce LLP', 31700, $1)`,
    [sentText],
  );
  await run(
    `INSERT INTO invoices (case_id, number, issue_date, due_date, status, bill_to_contact_id, bill_to_name, total_cents, paid_at, issued_text)
     VALUES (3, 'INV-1002', '2026-02-21', '2026-03-23', 'paid', 1, 'Marlow & Pierce LLP', 67500, '2026-03-01', $1)`,
    ['Invoice INV-1002\nFernhill Investigations\nBill to: Marlow & Pierce LLP\nTotal: $675.00'],
  );
  await run(
    "INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, invoice_id) VALUES (1, '2026-03-04', 90, $1, 9000, 1)",
    ['Service attempts and travel'],
  );
  await run(
    "INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, invoice_id) VALUES (1, '2026-03-06', 45, $1, 9000, 1)",
    ['Service and affidavit'],
  );
  await run(
    "INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, invoice_id) VALUES (3, '2026-02-10', 450, $1, 9000, 2)",
    ['Surveillance, day 1'],
  );
  await run(
    "INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, billable) VALUES (1, '2026-03-08', 30, $1, 9000, 0)",
    ['Phone call with the witness'],
  );
  await run("INSERT INTO expenses (case_id, expense_date, description, amount_cents, invoice_id) VALUES (1, '2026-03-04', $1, 2450, 1)", [
    'Mileage, 35 miles',
  ]);
  await run("INSERT INTO expenses (case_id, expense_date, description, amount_cents) VALUES (3, '2026-02-10', $1, 1200)", ['Parking']);
  await run('UPDATE service_jobs SET invoice_id = 1 WHERE id = 1');
  await run('INSERT INTO invoice_lines (invoice_id, description, amount_cents, sort_order) VALUES (1, $1, 1500, 1)', ['Rush fee']);

  await run(
    `INSERT INTO client_updates (case_id, sent_at, contact_id, recipient, method, summary, next_update_due)
     VALUES (1, '2026-03-06T19:00', 2, 'Dana Whitfield', 'email', $1, '2026-03-13')`,
    ['Served Mr Delaney in person at his home.'],
  );
  await run(
    "INSERT INTO client_updates (case_id, sent_at, recipient, method, summary) VALUES (3, '2026-02-11T09:00', 'Dana Whitfield', 'phone', $1)",
    ['Day 1 done; report to follow.'],
  );

  await run(
    "INSERT INTO calendar_events (case_id, title, kind, event_date, start_time, location) VALUES (1, $1, 'court_date', '2026-04-15', '09:00', $2)",
    ['Deposition', 'Marlow & Pierce LLP, conference room B'],
  );
  await run("INSERT INTO calendar_events (title, kind, event_date, notes) VALUES ($1, 'reminder', '2026-05-01', $2)", [
    'Insurance renewal',
    'Call the broker.',
  ]);
  await run("INSERT INTO calendar_events (title, kind, event_date) VALUES ($1, 'license_renewal', '2027-03-31')", ['PI license renewal']);
}
