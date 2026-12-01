import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb } from '../test/db';
import { DbError, getDb, isCheckViolation, isForeignKeyViolation, isUniqueViolation, setDbForTests } from './db';
import { SqlUsageError } from './sqlCheck';

afterEach(() => setDbForTests(null));

describe('getDb', () => {
  it('returns the database installed by createTestDb', async () => {
    const db = await createTestDb();
    expect(await getDb()).toBe(db);
  });

  it('fails clearly in a test that has not created a database', async () => {
    setDbForTests(null);
    await expect(getDb()).rejects.toThrow(/createTestDb/);
    // A failed open is not remembered.
    const db = await createTestDb();
    expect(await getDb()).toBe(db);
  });

  it('gives each test database its own data', async () => {
    const first = await createTestDb();
    await first.execute("INSERT INTO settings (key, value) VALUES ('business_name', 'A')");
    const second = await createTestDb();
    expect(await second.select('SELECT * FROM settings')).toEqual([]);
  });
});

describe('the in-memory database', () => {
  it('binds $N by number, whatever order they appear in', async () => {
    const db = await createTestDb();
    const rows = await db.select<{ a: string; b: string; again: string }>('SELECT $2 AS a, $1 AS b, $2 AS again', [
      'one',
      'two',
    ]);
    expect(rows).toEqual([{ a: 'two', b: 'one', again: 'two' }]);
  });

  it('returns rows keyed by the aliases in the SELECT', async () => {
    const db = await createTestDb();
    await db.execute("INSERT INTO cases (title, folder_path) VALUES ('A', 'C:\\A')");
    const rows = await db.select<{ id: number; folderPath: string; caseType: string }>(
      'SELECT id, folder_path AS folderPath, case_type AS caseType FROM cases',
    );
    expect(rows).toEqual([{ id: 1, folderPath: 'C:\\A', caseType: 'general' }]); // the schema's own default
  });

  it('reports rows affected and the last inserted id', async () => {
    const db = await createTestDb();
    const first = await db.execute("INSERT INTO cases (title, folder_path) VALUES ('A', 'a')");
    const second = await db.execute("INSERT INTO cases (title, folder_path) VALUES ('B', 'b')");
    expect(first).toEqual({ rowsAffected: 1, lastInsertId: 1 });
    expect(second).toEqual({ rowsAffected: 1, lastInsertId: 2 });

    const updated = await db.execute("UPDATE cases SET summary = 'x' WHERE id <= $1", [2]);
    expect(updated.rowsAffected).toBe(2);
    const none = await db.execute("UPDATE cases SET summary = 'y' WHERE id = $1", [99]);
    expect(none.rowsAffected).toBe(0);
    const selected = await db.execute('SELECT * FROM cases');
    expect(selected.rowsAffected).toBe(0);
  });

  it('stores numbers the way the desktop does: as floating point', async () => {
    // The desktop binds every number as a double, so a number written into a
    // text column reads back as "5.0". Integer columns still hold integers.
    const db = await createTestDb();
    await db.execute('INSERT INTO settings (key, value) VALUES ($1, $2)', ['invoice_next_number', 5]);
    const [setting] = await db.select<{ value: string }>('SELECT value FROM settings');
    expect(setting.value).toBe('5.0');

    await db.execute("INSERT INTO cases (title, folder_path) VALUES ('A', 'a')");
    await db.execute("INSERT INTO time_entries (case_id, work_date, minutes) VALUES ($1, '2026-11-27', $2)", [1, 90]);
    const [entry] = await db.select<{ minutes: number; kind: string }>(
      'SELECT minutes, typeof(minutes) AS kind FROM time_entries',
    );
    expect(entry).toEqual({ minutes: 90, kind: 'integer' });
  });

  it('treats undefined as null', async () => {
    const db = await createTestDb();
    const [row] = await db.select<{ value: null }>('SELECT $1 AS value', [undefined]);
    expect(row.value).toBeNull();
  });

  it('rejects SQL the desktop would mishandle', async () => {
    const db = await createTestDb();
    await expect(db.select('SELECT $1, $2', ['only one'])).rejects.toThrow(SqlUsageError);
    await expect(db.select('SELECT $1', ['a', 'b'])).rejects.toThrow(/never uses \$2/);
    await expect(db.select('SELECT ?', ['a'])).rejects.toThrow(/numbered placeholders/);
    await expect(db.select('SELECT :name', ['a'])).rejects.toThrow(/numbered placeholders/);
    await expect(db.execute('BEGIN')).rejects.toThrow(/Transactions are not available/);
    await expect(db.execute('  commit;')).rejects.toThrow(/Transactions are not available/);
    await expect(db.execute("UPDATE cases SET title = 'a'; DELETE FROM cases")).rejects.toThrow(/one statement/);
    await expect(db.select('SELECT $1', [true])).rejects.toThrow(/Store 1 or 0/);
    await expect(db.select('SELECT $1', [new Uint8Array([1])])).rejects.toThrow(/Only text, numbers and null/);
    await expect(db.select('SELECT $1', [Number.NaN])).rejects.toThrow(/finite/);
  });

  it('ignores placeholder-like text inside strings and comments', async () => {
    const db = await createTestDb();
    const rows = await db.select<{ a: string; b: string }>(
      "SELECT '$2 ? :x;' AS a, $1 AS b -- $3 ?\n /* $4; */ ;",
      ['real'],
    );
    expect(rows).toEqual([{ a: '$2 ? :x;', b: 'real' }]);
  });

  it('throws a DbError that says what the database refused', async () => {
    const db = await createTestDb();
    await db.execute("INSERT INTO settings (key, value) VALUES ('k', 'v')");
    const duplicate = await db.execute("INSERT INTO settings (key, value) VALUES ('k', 'w')").catch((e: unknown) => e);
    expect(duplicate).toBeInstanceOf(DbError);
    expect(isUniqueViolation(duplicate)).toBe(true);
    expect(isForeignKeyViolation(duplicate)).toBe(false);

    const orphan = await db.execute("INSERT INTO tasks (case_id, title) VALUES (5, 't')").catch((e: unknown) => e);
    expect(isForeignKeyViolation(orphan)).toBe(true);

    const badKind = await db
      .execute("INSERT INTO contacts (kind, name) VALUES ('robot', 'R2')")
      .catch((e: unknown) => e);
    expect(isCheckViolation(badKind)).toBe(true);

    await expect(db.select('SELECT nope FROM cases')).rejects.toThrow(DbError);
  });

  it('cascades deletes as the schema says', async () => {
    const db = await createTestDb();
    const c = await db.execute("INSERT INTO cases (title, folder_path) VALUES ('A', 'a')");
    await db.execute("INSERT INTO tasks (case_id, title) VALUES ($1, 'Call')", [c.lastInsertId]);
    await db.execute('DELETE FROM cases WHERE id = $1', [c.lastInsertId]);
    expect(await db.select('SELECT * FROM tasks')).toEqual([]);
  });
});

describe('heldMessage', () => {
  it('says plainly that the app waits to restart when the shell has closed the records', async () => {
    const { heldMessage } = await import('./db');
    expect(heldMessage('database sqlite:pitoolkit.db not loaded')).toMatch(/waiting to restart.*nothing was saved/);
    expect(heldMessage(new Error('UNIQUE constraint failed: cases.id'))).toBe('UNIQUE constraint failed: cases.id');
  });
});
