// The database and file layers log every rejected call once, with the
// operation and the scrubbed error, never the parameters or a file name, and
// pass the original result or error through unchanged.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestDb } from '../test/db';
import { getDb, isUniqueViolation, logFailures, setDbForTests, sqlForLog, type Db } from './db';
import { createCaseFolder, listCaseFiles, PREVIEW_CASES_FOLDER, readFile, saveDroppedFile } from './files';
import { clearSessionLogForTests, sessionLogLines } from './log';

beforeEach(() => {
  clearSessionLogForTests();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  setDbForTests(null);
});

const failures = () => sessionLogLines().filter((line) => line.includes('call failed'));

describe('the database layer', () => {
  it('logs a rejected call once, with the SQL but none of its values, and rethrows the same error', async () => {
    const db = logFailures(await createTestDb());
    await db.execute("INSERT INTO settings (key, value) VALUES ('business_name', $1)", ['Ashgrove Investigations']);
    let caught: unknown;
    try {
      await db.execute('INSERT INTO settings (key, value) VALUES ($1, $2)', ['business_name', 'Quartermaine & Co']);
    } catch (error) {
      caught = error;
    }
    expect(isUniqueViolation(caught)).toBe(true);

    // The very same error object reaches the caller.
    const original = new Error('UNIQUE constraint failed: settings.key');
    const failing: Db = { select: () => Promise.reject(original), execute: () => Promise.reject(original) };
    await expect(logFailures(failing).select('SELECT 1')).rejects.toBe(original);

    const lines = failures();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('operation=execute');
    expect(lines[0]).toContain('sql=INSERT INTO settings (key, value) VALUES ($1, $2)');
    expect(lines[0]).toContain('UNIQUE constraint failed: settings.key');
    for (const line of sessionLogLines()) {
      expect(line).not.toContain('Quartermaine');
      expect(line).not.toContain('Ashgrove');
    }
  });

  it('logs a call that throws before returning, and throws the same error', () => {
    const original = new Error('Placeholder $3 has no value');
    const throwing: Db = {
      select: () => {
        throw original;
      },
      execute: () => {
        throw original;
      },
    };
    expect(() => logFailures(throwing).execute('UPDATE cases SET title = $1 WHERE id = $3', ['Zebulon'])).toThrow(original);
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).not.toContain('Zebulon');
  });

  it('logs nothing for a call that works, and returns its result unchanged', async () => {
    const db = logFailures(await createTestDb());
    const result = await db.execute("INSERT INTO cases (title, folder_path) VALUES ($1, 'x')", ['Zebulon']);
    expect(result).toEqual({ rowsAffected: 1, lastInsertId: 1 });
    expect(await db.select('SELECT title FROM cases')).toEqual([{ title: 'Zebulon' }]);
    expect(sessionLogLines()).toEqual([]);
  });

  it('logs a backup made and a backup failed', async () => {
    const ok: Db = { select: async () => [], execute: async () => ({ rowsAffected: 0, lastInsertId: 0 }) };
    await logFailures(ok).execute('VACUUM INTO $1', ['Z:\\Quartermaine\\b.db']);
    const bad: Db = { select: async () => [], execute: () => Promise.reject(new Error('unable to open database: Z:\\Quartermaine\\b.db')) };
    await expect(logFailures(bad).execute('VACUUM INTO $1', ['Z:\\Quartermaine\\b.db'])).rejects.toThrow();
    const lines = sessionLogLines();
    expect(lines.some((line) => line.endsWith('Backup made'))).toBe(true);
    expect(lines.some((line) => line.endsWith('Backup failed'))).toBe(true);
    expect(lines.join('\n')).not.toContain('Quartermaine');
  });

  it('logs a database that cannot be opened', async () => {
    setDbForTests(null);
    await expect(getDb()).rejects.toThrow();
    expect(sessionLogLines().some((line) => line.includes('The records database could not be opened'))).toBe(true);
  });

  it('takes string literals and comments out of the SQL it logs', () => {
    expect(sqlForLog("SELECT * FROM cases WHERE title = 'Zebulon''s case' -- Ashgrove\n  AND id = $1 /* Quartermaine */")).toBe(
      "SELECT * FROM cases WHERE title = '?' AND id = $1",
    );
    expect(sqlForLog(`SELECT ${'x, '.repeat(200)}y`).length).toBeLessThanOrEqual(301);
  });
});

describe('the file layer', () => {
  it('logs a rejected call once, with the drive but not the folder or file name, and rethrows the same error', async () => {
    const folder = 'Z:\\Cases\\Zebulon Quartermaine';
    const caught = await listCaseFiles(folder).catch((error: unknown) => error);
    expect((caught as Error).message).toContain('Zebulon Quartermaine');

    const lines = failures();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('operation=listCaseFiles');
    expect(lines[0]).toContain('[path on Z:]');
    expect(lines[0]).not.toContain('Quartermaine');
  });

  it('logs a missing file without its name', async () => {
    await expect(readFile(`${PREVIEW_CASES_FOLDER}\\Ashgrove surveillance.docx`)).rejects.toThrow();
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).not.toContain('Ashgrove');
  });

  it('logs a saved file and a created folder by type and drive only', async () => {
    const folder = await createCaseFolder(PREVIEW_CASES_FOLDER, 'Ashgrove v. Quartermaine');
    await saveDroppedFile(folder, 'Quartermaine report.docx', new Uint8Array([1, 2, 3]));
    const text = sessionLogLines().join('\n');
    expect(text).toContain('A folder was created (on=Z:)');
    expect(text).toContain('A file was saved (type=docx, bytes=3, on=Z:)');
    expect(text).not.toContain('Ashgrove');
    expect(text).not.toContain('Quartermaine');
  });

  it('logs a duplicate folder without the name in the message', async () => {
    await createCaseFolder(PREVIEW_CASES_FOLDER, 'Philomena Case');
    await expect(createCaseFolder(PREVIEW_CASES_FOLDER, 'Philomena Case')).rejects.toThrow(/Philomena/);
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).not.toContain('Philomena');
  });
});
