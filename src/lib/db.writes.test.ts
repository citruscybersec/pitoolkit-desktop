// Holding writes while an update installs: writes already running finish,
// new ones wait, and they all go ahead if the install does not happen.

import { afterEach, describe, expect, it } from 'vitest';

import { guardWrites, holdWrites, releaseWrites, writesAreHeld, type Db } from './db';

function slowDb() {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const db: Db = {
    select: async <T,>() => [] as T[],
    execute: (sql: string) =>
      new Promise((done) => {
        started.push(sql);
        finish.set(sql, () => done({ rowsAffected: 1, lastInsertId: 0 }));
      }),
  };
  return { db: guardWrites(db), started, finish: (sql: string) => finish.get(sql)!() };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

afterEach(() => releaseWrites());

describe('holding writes', () => {
  it('holds at once when nothing is being written', async () => {
    expect(await holdWrites(50)).toBe(true);
    expect(writesAreHeld()).toBe(true);
  });

  it('waits for a running write to finish, then makes new ones wait', async () => {
    const { db, started, finish } = slowDb();
    const first = db.execute('UPDATE a SET b = 1');
    await tick();
    const holding = holdWrites(1000);
    const second = db.execute('UPDATE a SET b = 2');
    await tick();
    expect(started).toEqual(['UPDATE a SET b = 1']);
    finish('UPDATE a SET b = 1');
    await first;
    expect(await holding).toBe(true);
    await tick();
    expect(started).toEqual(['UPDATE a SET b = 1']);

    releaseWrites();
    await tick();
    expect(started).toEqual(['UPDATE a SET b = 1', 'UPDATE a SET b = 2']);
    finish('UPDATE a SET b = 2');
    await expect(second).resolves.toEqual({ rowsAffected: 1, lastInsertId: 0 });
  });

  it('gives up, holding nothing, when a write does not finish in time', async () => {
    const { db, started, finish } = slowDb();
    void db.execute('VACUUM INTO $1');
    await tick();
    expect(await holdWrites(20)).toBe(false);
    expect(writesAreHeld()).toBe(false);
    void db.execute('UPDATE a SET b = 3');
    await tick();
    expect(started).toHaveLength(2);
    finish('VACUUM INTO $1');
    finish('UPDATE a SET b = 3');
  });

  it('never holds reading', async () => {
    const { db } = slowDb();
    await holdWrites(50);
    await expect(db.select('SELECT 1')).resolves.toEqual([]);
  });

  it('counts a failed write as finished', async () => {
    const failing = guardWrites({
      select: async <T,>() => [] as T[],
      execute: async () => {
        throw new Error('UNIQUE constraint failed');
      },
    });
    await expect(failing.execute('INSERT INTO a VALUES (1)')).rejects.toThrow('UNIQUE');
    expect(await holdWrites(20)).toBe(true);
  });
});
