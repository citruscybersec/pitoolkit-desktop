import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';

import { createTestDb } from '../test/db';
import { migrations } from './memoryDb';

// Rust turns CRLF line endings inside string literals into LF, so a Windows
// checkout of lib.rs must be read the same way.
const libRs = Object.values(
  import.meta.glob<string>('/src-tauri/src/lib.rs', { query: '?raw', import: 'default', eager: true }),
)[0].replace(/\r\n/g, '\n');

interface RustMigration {
  version: number;
  description: string;
  /** Inline SQL text, for versions 1 and 2. */
  inline?: string;
  /** File name in migrations/, for `include_str!` entries. */
  file?: string;
}

function rustMigrations(): RustMigration[] {
  const found: RustMigration[] = [];
  const entry =
    /Migration\s*\{\s*version:\s*(\d+),\s*description:\s*"([^"]*)",\s*sql:\s*(?:"((?:[^"\\]|\\.)*)"|include_str!\("\.\.\/\.\.\/migrations\/([^"]+)"\)),\s*kind:\s*MigrationKind::Up,\s*\}/g;
  for (const match of libRs.matchAll(entry)) {
    found.push({ version: Number(match[1]), description: match[2], inline: match[3], file: match[4] });
  }
  return found;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const tableSql = async (db: import('./db').Db) =>
  db.select<{ name: string; sql: string }>(
    "SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );

describe('migrations', () => {
  it('are numbered 0001 upwards with no gaps', () => {
    const versions = migrations().map((m) => m.version);
    expect(versions[0]).toBe(1);
    expect(versions).toEqual(versions.map((_, i) => i + 1));
  });

  it('all apply cleanly to an empty database and create every v1 table', async () => {
    const db = await createTestDb();
    const tables = (await tableSql(db)).filter((row) => /^CREATE TABLE/i.test(row.sql)).map((row) => row.name);
    expect(tables.sort()).toEqual(
      [
        'calendar_events',
        'case_contacts',
        'case_services',
        'contact_categories',
        'case_emails',
        'cases',
        'client_updates',
        'contacts',
        'evidence',
        'evidence_files',
        'expenses',
        'invoice_lines',
        'invoices',
        'service_attempts',
        'service_job_fees',
        'service_jobs',
        'settings',
        'surveillance_entries',
        'surveillance_sessions',
        'tasks',
        'time_entries',
      ].sort(),
    );
  });

  it('enforce foreign keys', async () => {
    const db = await createTestDb();
    await expect(db.execute("INSERT INTO tasks (case_id, title) VALUES (999, 'Orphan')")).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
    await expect(
      db.execute("INSERT INTO case_contacts (case_id, contact_id) VALUES (1, 1)"),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/);
  });

  it('keep a test-build case readable after the upgrade', async () => {
    // A case as test build 0.1.0 wrote it gets the new columns' defaults.
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.exec('PRAGMA foreign_keys = ON;');
    const [first, second, ...later] = migrations();
    raw.exec(first.sql);
    raw.exec(second.sql);
    raw.exec("INSERT INTO cases (title, client, jurisdiction, folder_path) VALUES ('Old case', 'A firm', 'A county', 'C:\\Cases\\Old')");
    for (const migration of later) raw.exec(migration.sql);
    const [result] = raw.exec('SELECT title, client, case_type, status, client_contact_id, due_date, summary FROM cases');
    // Its old "General" type said nothing about the kind of matter: it is now not set.
    expect(result.values).toEqual([['Old case', 'A firm', 'not_set', 'open', null, null, '']]);
    raw.close();
  });
});

const dbfilesRs = Object.values(
  import.meta.glob<string>('/crates/dbfiles/src/lib.rs', { query: '?raw', import: 'default', eager: true }),
)[0];
const dbTs = Object.values(import.meta.glob<string>('/src/lib/db.ts', { query: '?raw', import: 'default', eager: true }))[0];

describe('the desktop shell (src-tauri/src/lib.rs)', () => {
  it('takes the schema version for the start-up checks from the migration list, and from nowhere else', () => {
    // The highest version the restore and upgrade checks know is the last
    // entry of migrations(), the list the SQL plugin is given. There is no
    // second number to keep in step.
    const builders = [...libRs.matchAll(/dbfiles::Schema::new\((.*)\)\s*$/gm)].map((m) => m[1].replace(/\s+/g, ''));
    expect(builders).toEqual(['migrations().iter().map(|m|(m.version,m.sql))']);
    expect(libRs).not.toMatch(/(APP|LATEST|CURRENT)_?SCHEMA_?VERSION/i);
    expect(libRs).toMatch(/\.add_migrations\(DATABASE, migrations\(\)\)/);
  });

  it('uses the same database file name in the shell, the screens and the restore code', () => {
    const shell = /const DATABASE: &str = "sqlite:([^"]+)";/.exec(libRs)?.[1];
    const restore = /pub const DATABASE_FILE: &str = "([^"]+)";/.exec(dbfilesRs)?.[1];
    const screens = /const DATABASE = 'sqlite:([^']+)';/.exec(dbTs)?.[1];
    expect(shell).toBe('pitoolkit.db');
    expect(restore).toBe(shell);
    expect(screens).toBe(shell);
  });

  it('applies a waiting restore in a plugin registered before the SQL plugin, and preloads no database', () => {
    const restoreAt = libRs.indexOf('.plugin(restore_on_start())');
    const sqlAt = libRs.indexOf('tauri_plugin_sql::Builder::default()');
    expect(restoreAt).toBeGreaterThan(0);
    expect(restoreAt).toBeLessThan(sqlAt);
    // Through the password crate, which wraps dbfiles::apply_pending_restore.
    expect(libRs).toMatch(/protect::finish_restore\(/);
    const config = Object.values(
      import.meta.glob<string>('/src-tauri/tauri.conf.json', { query: '?raw', import: 'default', eager: true }),
    )[0];
    expect(config).not.toMatch(/preload/);
  });

  it('lists every migration once, in order, with versions 1 to N', () => {
    const versions = rustMigrations().map((m) => m.version);
    expect(versions).toEqual(migrations().map((m) => m.version));
  });

  it('references every migration file numbered 0003 or higher with the matching version', () => {
    const byVersion = new Map(rustMigrations().map((m) => [m.version, m]));
    for (const migration of migrations().filter((m) => m.version >= 3)) {
      const rust = byVersion.get(migration.version);
      expect(rust, `lib.rs has no version ${migration.version}`).toBeDefined();
      expect(rust!.file, `version ${migration.version} must use include_str!`).toBe(migration.fileName);
    }
  });

  it('keeps versions 1 and 2 exactly as shipped in test build 0.1.0', async () => {
    // A changed checksum would stop the installed app from opening its database.
    const [one, two] = rustMigrations();
    expect(one.inline).toBeDefined();
    expect(two.inline).toBeDefined();
    expect(await sha256(one.inline!)).toBe('8769f629d6152b52be6a6bc0bcbf8cb63d8df64854ee7271d772c3693b683fda');
    expect(await sha256(two.inline!)).toBe('d34c7bbbb1097393cbc1ea6ed747fbe79bc114080175d9bcb0b7da7fa14daab7');
  });

  it('builds the same schema as the migration files', async () => {
    // What the desktop runs: inline SQL for 1 and 2, then the files.
    const SQL = await initSqlJs();
    const desktop = new SQL.Database();
    const files = new Map(migrations().map((m) => [m.fileName, m.sql]));
    for (const migration of rustMigrations()) {
      desktop.exec(migration.inline ?? files.get(migration.file!)!);
    }
    const [desktopSchema] = desktop.exec(
      "SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    desktop.close();

    const preview = await tableSql(await createTestDb());
    const squash = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
    expect(desktopSchema.values.map(([name, sql]) => [name, squash(String(sql))])).toEqual(
      preview.map((row) => [row.name, squash(row.sql)]),
    );
  });
});
