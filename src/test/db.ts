// Test databases: a fresh in-memory database with every migration applied.

import initSqlJs, { type SqlJsStatic } from 'sql.js';

import { setDbForTests, type Db } from '../lib/db';
import { createMemoryDb } from '../lib/memoryDb';

let engine: Promise<SqlJsStatic> | null = null;

/**
 * Creates a fresh in-memory database with all migrations applied and makes
 * `getDb()` return it, so repo functions under test use it.
 */
export async function createTestDb(): Promise<Db> {
  engine ??= initSqlJs();
  const db = createMemoryDb(await engine);
  setDbForTests(db);
  return db;
}
