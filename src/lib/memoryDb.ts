// An in-memory sql.js database that behaves, from the caller's side, like the
// desktop one: `$N` bound by number, foreign keys on, numbers bound as
// floating point, column values keyed by the aliases in the SELECT, and
// `{ rowsAffected, lastInsertId }` from every execute.
//
// Used by the browser preview and by tests only. It is never part of the
// desktop build.

import type { Database, SqlJsStatic, SqlValue as SqlJsValue } from 'sql.js';

import type { Db } from './db';
import { DbError } from './db';
import { checkStatement, type CheckedStatement } from './sqlCheck';

const migrationFiles = import.meta.glob<string>('/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export interface MigrationFile {
  version: number;
  fileName: string;
  sql: string;
}

/** Every file in `migrations/`, in version order. */
export function migrations(): MigrationFile[] {
  return Object.entries(migrationFiles)
    .map(([path, sql]) => {
      const fileName = path.split('/').pop() ?? path;
      const match = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(fileName);
      if (!match) throw new Error(`Migration file "${fileName}" is not named NNNN_name.sql.`);
      return { version: Number(match[1]), fileName, sql };
    })
    .sort((a, b) => a.version - b.version);
}

/** A new, empty in-memory database with every migration applied. */
export function createMemoryDb(SQL: SqlJsStatic): Db {
  const database = new SQL.Database();
  database.exec('PRAGMA foreign_keys = ON;');
  for (const migration of migrations()) {
    try {
      applyMigration(database, migration.sql);
    } catch (error) {
      database.close();
      throw new DbError(`Migration ${migration.fileName} failed: ${(error as Error).message}`);
    }
  }
  return wrap(database);
}

/**
 * Runs one migration the way the desktop's SQL plugin does: in a single
 * transaction, with foreign keys on, so a statement that fails undoes the
 * whole step and leaves the database as it was. Throws the failure.
 */
export function applyMigration(database: Database, sql: string): void {
  // Foreign keys cannot be switched inside a transaction, so before it.
  database.exec('PRAGMA foreign_keys = ON;');
  database.exec('BEGIN');
  try {
    database.exec(sql);
    database.exec('COMMIT');
  } catch (error) {
    // A failed statement may already have ended the transaction.
    try {
      database.exec('ROLLBACK');
    } catch {
      // Nothing left to undo.
    }
    throw error;
  }
}

function wrap(database: Database): Db {
  return {
    async select<T>(sql: string, params: unknown[] = []) {
      const checked = checkStatement(sql, params);
      return run(database, sql, checked, true) as T[];
    },
    async execute(sql: string, params: unknown[] = []) {
      const checked = checkStatement(sql, params);
      const before = totalChanges(database);
      run(database, sql, checked, false);
      // sqlite3_changes() keeps the count of the last INSERT, UPDATE or
      // DELETE, so a statement that changed nothing must not report it.
      const rowsAffected = totalChanges(database) === before ? 0 : database.getRowsModified();
      const lastInsertId = Number(scalar(database, 'SELECT last_insert_rowid()'));
      return { rowsAffected, lastInsertId };
    },
  };
}

function run(database: Database, sql: string, checked: CheckedStatement, collect: boolean) {
  const statement = (() => {
    try {
      return database.prepare(asDesktopBinds(sql, checked));
    } catch (error) {
      throw new DbError((error as Error).message);
    }
  })();
  try {
    const named: Record<string, SqlJsValue> = {};
    checked.values.forEach((value, n) => {
      named[`$${n + 1}`] = value;
    });
    if (checked.values.length > 0) statement.bind(named);

    const rows: Record<string, unknown>[] = [];
    while (statement.step()) {
      if (collect) rows.push(toPlainRow(statement.getAsObject()));
    }
    return rows;
  } catch (error) {
    throw new DbError((error as Error).message);
  } finally {
    statement.free();
  }
}

/**
 * The desktop binds every number as a double. sql.js would bind whole numbers
 * as integers, which differs when the column has text affinity (`5` versus
 * `5.0`), so each numeric placeholder is wrapped to bind the same value.
 */
function asDesktopBinds(sql: string, checked: CheckedStatement): string {
  let out = '';
  let from = 0;
  for (const placeholder of checked.placeholders) {
    const value = checked.values[placeholder.index - 1];
    if (typeof value !== 'number') continue;
    out += sql.slice(from, placeholder.start) + `CAST($${placeholder.index} AS REAL)`;
    from = placeholder.end;
  }
  return out + sql.slice(from);
}

/** BLOBs arrive from the desktop as arrays of byte values. */
function toPlainRow(row: Record<string, SqlJsValue>): Record<string, unknown> {
  const plain: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    plain[key] = value instanceof Uint8Array ? Array.from(value) : value;
  }
  return plain;
}

function totalChanges(database: Database): number {
  return Number(scalar(database, 'SELECT total_changes()'));
}

function scalar(database: Database, sql: string): SqlJsValue {
  const result = database.exec(sql);
  return result[0]?.values[0]?.[0] ?? null;
}
