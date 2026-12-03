// The one way into the local database.
//
// In the installed app this is the SQLite file `pitoolkit.db` in the app's
// own data folder, opened through the Tauri SQL plugin. In a browser
// (`npm run dev`, `npm run build:preview`) and in tests it is an in-memory
// sql.js database with every migration applied; nothing is kept.
//
// Rules (see AGENTS.md): `$1`, `$2`, … placeholders with a params array; one
// statement per call; no transactions; alias snake_case columns to camelCase
// in the SELECT. Pass only text, numbers and null. Numbers reach the desktop
// database as floating point, so store a number in a text column as a string.

import { invoke } from '@tauri-apps/api/core';
import Database from '@tauri-apps/plugin-sql';

import { insideApp, isTest } from './env';
import { errorMessage } from './errors';
import { describeError, log } from './log';
import { checkStatement } from './sqlCheck';

export interface Db {
  select<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<{ rowsAffected: number; lastInsertId: number }>;
}

/** A statement the database refused, or a database that could not be opened. */
export class DbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DbError';
  }
}

/** True when a write was refused because it would duplicate a UNIQUE value. */
export function isUniqueViolation(error: unknown): boolean {
  return /UNIQUE constraint failed/i.test(errorMessage(error));
}

/** True when a write was refused because a linked record does not exist (or still has links). */
export function isForeignKeyViolation(error: unknown): boolean {
  return /FOREIGN KEY constraint failed/i.test(errorMessage(error));
}

/** True when a write was refused by a CHECK rule in the schema. */
export function isCheckViolation(error: unknown): boolean {
  return /CHECK constraint failed/i.test(errorMessage(error));
}

const DATABASE = 'sqlite:pitoolkit.db';

let testDb: Db | null = null;
let opening: Promise<Db> | null = null;

/**
 * Returns the database, opening it on first use. If opening fails, the
 * error is not remembered: the next call tries again.
 */
export function getDb(): Promise<Db> {
  if (testDb) return Promise.resolve(testDb);
  opening ??= openDb().catch((error: unknown) => {
    opening = null;
    log.error('The records database could not be opened', { error: describeError(error) });
    throw error instanceof DbError
      ? error
      : new DbError(
          `The records database could not be opened. ${errorMessage(error)} Close the app and open it again. If this keeps happening, restart the computer.`,
        );
  });
  return opening;
}

/** Makes `getDb()` return `db` (or go back to normal with `null`). For tests only. */
export function setDbForTests(db: Db | null): void {
  testDb = db;
}

// ---------------------------------------------------------------------------
// Holding writes while an update installs. On Windows the update's installer
// closes the app at once, so nothing may be half-way through a write then.
// `holdWrites` waits for the writes already sent to finish and makes new ones
// wait; `releaseWrites` lets them go if the install does not happen.

let writesHeld = false;
let writesRunning = 0;
const writesIdle = new Set<() => void>();
const heldWrites = new Set<() => void>();

/**
 * Waits up to `timeoutMs` for every write already sent to finish, and from
 * then on makes new writes wait. Resolves to `true` when nothing is being
 * written; to `false` (holding nothing) if a write is still running.
 */
export async function holdWrites(timeoutMs = 10_000): Promise<boolean> {
  writesHeld = true;
  if (writesRunning === 0) return true;
  const idle = await new Promise<boolean>((done) => {
    const finish = (value: boolean) => {
      writesIdle.delete(onIdle);
      clearTimeout(timer);
      done(value);
    };
    const onIdle = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    writesIdle.add(onIdle);
  });
  if (!idle) releaseWrites();
  return idle;
}

/** Lets held writes, and new ones, run again. */
export function releaseWrites(): void {
  writesHeld = false;
  for (const go of [...heldWrites]) go();
  heldWrites.clear();
}

/** True while `holdWrites` is holding them. */
export function writesAreHeld(): boolean {
  return writesHeld;
}

/** `db`, with every `execute` counted and held back while `holdWrites` is in force. */
export function guardWrites(db: Db): Db {
  return {
    select<T>(sql: string, params?: unknown[]) {
      return db.select<T>(sql, params);
    },
    async execute(sql: string, params?: unknown[]) {
      while (writesHeld) {
        await new Promise<void>((go) => heldWrites.add(go));
      }
      writesRunning += 1;
      try {
        return await db.execute(sql, params);
      } finally {
        writesRunning -= 1;
        if (writesRunning === 0) for (const done of [...writesIdle]) done();
      }
    },
  };
}

async function openDb(): Promise<Db> {
  return guardWrites(await openAnyDb());
}

async function openAnyDb(): Promise<Db> {
  if (insideApp) return openDesktopDb();
  if (isTest) {
    throw new DbError('No test database. Call createTestDb() from src/test/db.ts first.');
  }
  // Written out here, not taken from env.ts, so the desktop build can see
  // this branch is dead and leave sql.js out entirely.
  if (import.meta.env.DEV || import.meta.env.MODE === 'preview') {
    const { openPreviewDb } = await import('./preview');
    const db = logFailures(await openPreviewDb());
    log.info('Preview database opened (in memory; nothing is saved)');
    return db;
  }
  throw new DbError('The records database is only available inside the installed app.');
}

async function openDesktopDb(): Promise<Db> {
  // For plain records (every install today) the shell answers false and the
  // plugin loads them, as always. Encrypted records are opened by the shell,
  // with the key on every connection, once they are unlocked; they are then
  // used as they are. Locked records are refused here with a message.
  // While a change to the password waits for the restart, the shell refuses
  // here, with a message that says so.
  const openedByShell = await invoke<boolean>('records_opened_by_shell');
  const sqlite = openedByShell ? Database.get(DATABASE) : await Database.load(DATABASE);
  // Not awaited: the screens do not wait for the log.
  void logSchema(sqlite);
  return logFailures({
    async select<T>(sql: string, params: unknown[] = []) {
      const { values } = checkStatement(sql, params);
      try {
        return await sqlite.select<T[]>(sql, values);
      } catch (error) {
        throw new DbError(heldMessage(error));
      }
    },
    async execute(sql: string, params: unknown[] = []) {
      const { values } = checkStatement(sql, params);
      try {
        const result = await sqlite.execute(sql, values);
        return { rowsAffected: result.rowsAffected, lastInsertId: result.lastInsertId ?? 0 };
      } catch (error) {
        throw new DbError(heldMessage(error));
      }
    },
  });
}

/**
 * The SQL plugin's answer once the shell has closed the records to hold
 * writes for a change to the password ("database … not loaded"), in plain
 * words. Any other error is passed on as it is.
 */
export function heldMessage(error: unknown): string {
  const message = errorMessage(error);
  return /\bnot loaded\b/i.test(message)
    ? 'PIToolkit is waiting to restart to finish the change to your password, so nothing was saved. Close PIToolkit and open it again.'
    : message;
}

/** Logs the schema version, and the steps applied by this start (installed in the last two minutes). Never throws. */
async function logSchema(sqlite: Database): Promise<void> {
  try {
    const rows = await sqlite.select<{ version: number; description: string; recent: number }[]>(
      "SELECT version, description, (installed_on >= datetime('now', '-2 minutes')) AS recent FROM _sqlx_migrations WHERE success = 1 ORDER BY version",
    );
    for (const row of rows) {
      if (row.recent) log.info('Schema step applied', { version: row.version, step: row.description });
    }
    log.info('Records database opened', { schemaVersion: rows.length > 0 ? rows[rows.length - 1].version : 0 });
  } catch (error) {
    log.warn('Records database opened; its schema version could not be read', { error: describeError(error) });
  }
}

/** SQL for the log: string literals and comments removed (they could hold a record's text), on one line, cut short. */
export function sqlForLog(sql: string): string {
  const text = sql
    .replace(/'(?:[^']|'')*'?/g, "'?'")
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function logRejected(operation: 'select' | 'execute', sql: string, error: unknown): void {
  // The parameters are never logged: they are what the PI typed.
  log.warn('A database call failed', { operation, sql: sqlForLog(sql), error: describeError(error) });
}

/**
 * The same database, with every rejected call logged once: the operation,
 * the SQL text and the scrubbed error, never the parameters. What each call
 * returns or throws is unchanged: the original error is rethrown as it was,
 * so checks such as `isUniqueViolation` still see SQLite's message.
 */
export function logFailures(db: Db): Db {
  return {
    select<T>(sql: string, params?: unknown[]) {
      let result: Promise<T[]>;
      try {
        result = db.select<T>(sql, params);
      } catch (error) {
        logRejected('select', sql, error);
        throw error;
      }
      return result.catch((error: unknown) => {
        logRejected('select', sql, error);
        throw error;
      });
    },
    execute(sql: string, params?: unknown[]) {
      let result: Promise<{ rowsAffected: number; lastInsertId: number }>;
      try {
        result = db.execute(sql, params);
      } catch (error) {
        logRejected('execute', sql, error);
        throw error;
      }
      if (/^\s*VACUUM\s+INTO\b/i.test(sql)) {
        // The only VACUUM INTO is "Back up now" (src/features/settings/backup.ts).
        return result.then(
          (done) => {
            log.info('Backup made');
            return done;
          },
          (error: unknown) => {
            logRejected('execute', sql, error);
            log.warn('Backup failed');
            throw error;
          },
        );
      }
      return result.catch((error: unknown) => {
        logRejected('execute', sql, error);
        throw error;
      });
    },
  };
}
