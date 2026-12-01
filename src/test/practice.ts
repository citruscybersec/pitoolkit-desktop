// A made-up practice in a test database: the same generator as
// `npm run records:large` (scripts/make-large-records.mjs), at a small size,
// with every statement the screens send counted. For the tests that guard
// how the app copes with many records (src/test/scale.test.tsx).

import initSqlJs, { type Database, type SqlJsStatic, type Statement } from 'sql.js';

import { fillPractice, type PracticeDatabase, type PracticeFacts } from '../../scripts/make-large-records.mjs';
import { setDbForTests, type Db } from '../lib/db';
import { createMemoryDb, migrations } from '../lib/memoryDb';

let engine: Promise<SqlJsStatic> | null = null;

/** sql.js behind the small part of node:sqlite's interface the generator uses. */
function asPracticeDatabase(database: Database): PracticeDatabase {
  const lastId = database.prepare('SELECT last_insert_rowid()');
  const statements = new Map<string, Statement>();
  const statement = (sql: string) => {
    let found = statements.get(sql);
    if (!found) {
      found = database.prepare(sql);
      statements.set(sql, found);
    }
    return found;
  };
  return {
    prepare: (sql) => ({
      run(...params) {
        statement(sql).run(params as never);
        lastId.step();
        const id = Number(lastId.get()[0]);
        lastId.reset();
        return { lastInsertRowid: id };
      },
      get(...params) {
        const st = statement(sql);
        st.bind(params as never);
        st.step();
        const row = st.getAsObject();
        st.reset();
        return row;
      },
    }),
  };
}

export interface CountedStatement {
  sql: string;
  params: unknown[];
}

export interface Practice {
  db: Db;
  facts: PracticeFacts;
  /** The sql.js database itself, for EXPLAIN QUERY PLAN. */
  raw: Database;
  /** Every statement sent since the last `take()`, and clears the list. */
  take(): CountedStatement[];
}

/**
 * A database with every migration and a practice of `cases` cases, the
 * busiest case scaled by `busyScale`. `getDb()` returns it, counting every
 * statement.
 */
export async function createPracticeDb(cases: number, options: { seed?: number; busyScale?: number } = {}): Promise<Practice> {
  const SQL = await (engine ??= initSqlJs());
  const raw = new SQL.Database();
  raw.exec('PRAGMA foreign_keys = ON;');
  for (const migration of migrations()) raw.exec(migration.sql);
  raw.exec('BEGIN');
  const facts = fillPractice(asPracticeDatabase(raw), { cases, seed: options.seed ?? 42, busyScale: options.busyScale ?? 0.05, appVersion: __APP_VERSION__ });
  raw.exec('COMMIT');

  // Wrapped by the very code test databases are made with, the migrations
  // already applied left out (as src/test/records.ts does for a saved file).
  raw.exec = (() => []) as Database['exec'];
  const handOver = { ...SQL, Database: function Filled() { return raw; } } as unknown as SqlJsStatic;
  let inner: Db;
  try {
    inner = createMemoryDb(handOver);
  } finally {
    delete (raw as { exec?: unknown }).exec;
  }

  let sent: CountedStatement[] = [];
  const db: Db = {
    select(sql, params = []) {
      sent.push({ sql, params });
      return inner.select(sql, params);
    },
    execute(sql, params = []) {
      sent.push({ sql, params });
      return inner.execute(sql, params);
    },
  };
  setDbForTests(db);
  return {
    db,
    facts,
    raw,
    take() {
      const out = sent;
      sent = [];
      return out;
    },
  };
}
