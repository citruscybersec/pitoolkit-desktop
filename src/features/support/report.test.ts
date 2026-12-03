import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setDbForTests } from '../../lib/db';
import { listCaseFiles, PREVIEW_CASES_FOLDER } from '../../lib/files';
import { clearSessionLogForTests, describeError, log } from '../../lib/log';
import { BACKUP_FOLDER, BUSINESS_EMAIL, BUSINESS_NAME, INVOICE_PREFIX, LAST_BACKUP_AT, setSetting, TEMPLATES_FOLDER } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { WHATS_NEW_LAST_SEEN } from '../whatsnew/repo';
import { buildSupportText, gatherSupportFacts, NOT_AVAILABLE, passwordWords, supportFileName } from './report';
import { countRecords, schemaVersion } from './repo';
import { lastLines, MAX_LOG_LINES, rescrubLine, windowsName } from './system';

// Distinctive values seeded into every part of the database. None may appear in the support file.
const SECRETS = [
  'Quartermaine',
  'Zebulon',
  'Philomena',
  'Ashgrove',
  'Marchbanks',
  'QRT-',
  'zq@ashgrove.example',
  '41 Elm Street',
  'Saw subject enter',
  '98765',
];

const NOW = new Date(2026, 10, 27, 14, 5, 0);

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

async function seedFull() {
  const db = await createTestDb();
  const contact = await db.execute(
    "INSERT INTO contacts (kind, name, email, address, notes) VALUES ('person', $1, $2, $3, $4)",
    ['Philomena Ashgrove', 'zq@ashgrove.example', '41 Elm Street', 'Marchbanks family friend'],
  );
  await db.execute('INSERT INTO cases (title, folder_path, client_contact_id, summary) VALUES ($1, $2, $3, $4)', [
    'Zebulon Quartermaine v. Ashgrove',
    `${PREVIEW_CASES_FOLDER}`,
    contact.lastInsertId,
    'Saw subject enter the building',
  ]);
  await db.execute('INSERT INTO cases (title, folder_path) VALUES ($1, $2)', [
    'Marchbanks surveillance',
    'Y:\\Cases\\Marchbanks Quartermaine',
  ]);
  await db.execute('INSERT INTO cases (title, folder_path) VALUES ($1, $2)', ['Third', '\\\\nas01\\cases\\Zebulon']);
  await setSetting(BUSINESS_NAME, 'Ashgrove Investigations');
  await setSetting(BUSINESS_EMAIL, 'zq@ashgrove.example');
  await setSetting(INVOICE_PREFIX, 'QRT-');
  await setSetting(BACKUP_FOLDER, 'Z:\\Cases');
  await setSetting(TEMPLATES_FOLDER, 'Y:\\Quartermaine templates');
  await setSetting(LAST_BACKUP_AT, new Date(2026, 10, 20, 9, 0, 0).toISOString());
  await setSetting(WHATS_NEW_LAST_SEEN, '0.2.0');

  // Log lines carrying the same values, as a failing screen would produce them.
  await listCaseFiles('Y:\\Cases\\Marchbanks Quartermaine').catch(() => {});
  log.warn('A file call failed', { error: describeError(new Error('Could not use "Z:\\Cases\\Zebulon\\98765.pdf"')) });
  return db;
}

const expectNoSecret = (text: string) => {
  for (const secret of SECRETS) expect(text, `"${secret}" leaked`).not.toContain(secret);
};

describe('the support file', () => {
  it('describes a full database without any of its contents', async () => {
    await seedFull();
    const text = buildSupportText(await gatherSupportFacts(NOW));
    expectNoSecret(text);

    expect(text).toContain(`PIToolkit: ${__APP_VERSION__}`);
    expect(text).toContain('Records at start-up: no records file yet');
    expect(text).toContain('Business name: yes');
    expect(text).toContain('Investigator name: no');
    expect(text).toContain('Invoice prefix: yes');
    expect(text).toContain("What's new last shown for: 0.2.0");
    expect(text).toContain('Backup folder: on Z:, can be reached');
    expect(text).toContain('Templates folder: on Y:, cannot be reached');
    expect(text).toContain('Where new case folders are made: not set');
    expect(text).toContain('Case folders on Z:: 1 case, all can be reached');
    expect(text).toContain('Case folders on Y:: 1 case, 1 cannot be reached');
    expect(text).toContain('Case folders on \\\\nas01\\cases: 1 case, 1 cannot be reached');
    expect(text).toMatch(/\r\ncases: 3\r\n/);
    expect(text).toMatch(/\r\ncontacts: 1\r\n/);
    expect(text).toMatch(/\r\nsettings: 7\r\n/);
    expect(text).toContain('Last backup: 2026-11-20 09:00:00');
    expect(text).toContain('(7 days ago)');
    // The log is there, newest last, scrubbed.
    expect(text).toContain('Preview has no log file');
    expect(text).toContain('operation=listCaseFiles');
    expect(text.indexOf('operation=listCaseFiles')).toBeLessThan(text.indexOf('Could not use "[path on Z:]"'));
    expect(text).not.toContain(NOT_AVAILABLE);
    expect(text.endsWith('== End of the support file\r\n')).toBe(true);
  });

  it('describes an empty database', async () => {
    await createTestDb();
    const text = buildSupportText(await gatherSupportFacts(NOW));
    expect(text).toContain('Business name: no');
    expect(text).toContain('Backup folder: not set');
    expect(text).toContain('Case folders: no cases');
    expect(text).toMatch(/\r\ncases: 0\r\n/);
    expect(text).toContain('Last backup: none recorded');
    expect(text).not.toContain(NOT_AVAILABLE);
  });

  it('is still written when the database cannot be opened', async () => {
    setDbForTests(null);
    log.error('The records database could not be opened', { error: 'DbError: Simulated' });
    const text = buildSupportText(await gatherSupportFacts(NOW));
    expect(text).toContain(`PIToolkit: ${__APP_VERSION__}`);
    expect(text).toContain('Records at start-up: no records file yet');
    expect(text).toContain(`Records format now: ${NOT_AVAILABLE}`);
    expect(text).toContain(`Settings: ${NOT_AVAILABLE}`);
    expect(text).toContain(`Saved folders: ${NOT_AVAILABLE}`);
    expect(text).toContain(`Case folders: ${NOT_AVAILABLE}`);
    expect(text).toContain(`Records: ${NOT_AVAILABLE}`);
    expect(text).toContain(`Last backup: ${NOT_AVAILABLE}`);
    expect(text).toContain('The records database could not be opened');
  });

  it('is named after the local date and time', () => {
    expect(supportFileName(NOW)).toBe('PIToolkit support 2026-11-27 1405.txt');
    expect(supportFileName(new Date(2027, 0, 3, 7, 9))).toBe('PIToolkit support 2027-01-03 0709.txt');
  });
});

describe('the password in the support file', () => {
  it('is said in fixed words only', () => {
    expect(passwordWords({ state: 'off' })).toEqual(['protected: no']);
    expect(passwordWords({ state: 'unlocked', keyId: 'F35F-A2ED-BC3B-8D60', keyFile: 'ok' })).toEqual(['protected: yes', 'key file: ok', 'opened: yes']);
    for (const keyFile of ['missing', 'damaged', 'newer'] as const) {
      expect(passwordWords({ state: 'locked', keyFile })).toEqual(['protected: yes', `key file: ${keyFile}`, 'opened: no']);
    }
    expect(passwordWords({ state: 'not-available' })).toEqual(['protected: not available in this build']);
  });

  it('never calls locked records unreadable, and never shows the key ID', async () => {
    const facts = await gatherSupportFacts(NOW);
    const locked = {
      ...facts,
      lock: { state: 'locked' as const, keyId: 'F35F-A2ED-BC3B-8D60', keyFile: 'ok' as const },
      startup: { ok: true as const, value: { status: { state: 'unreadable' as const, message: 'The records are protected by a password and have not been opened yet.' }, restore: null, restorePending: false, unfinished: null, folder: 'C:\\Data' } },
    };
    const text = buildSupportText(locked);
    expect(text).toContain('Records at start-up: protected by a password, not opened yet');
    expect(text).toContain('== Password\r\nprotected: yes\r\nkey file: ok\r\nopened: no');
    expect(text).not.toContain('not a database');
    expect(text).not.toContain('could not be read');
    expect(text).not.toContain('F35F-A2ED-BC3B-8D60');
  });
});

describe('the support repo', () => {
  it('counts every table and reports no recorded schema in the test database', async () => {
    const db = await createTestDb();
    await db.execute("INSERT INTO cases (title, folder_path) VALUES ('A', 'a'), ('B', 'b')");
    const counts = await countRecords();
    expect(counts.find((c) => c.table === 'cases')?.rows).toBe(2);
    expect(counts.find((c) => c.table === 'invoices')?.rows).toBe(0);
    expect(counts.some((c) => c.table.startsWith('sqlite_'))).toBe(false);
    expect(await schemaVersion()).toBeNull();
  });

  it('reads the schema version the desktop records', async () => {
    const db = await createTestDb();
    await db.execute('CREATE TABLE _sqlx_migrations (version INTEGER, description TEXT, success INTEGER)');
    await db.execute("INSERT INTO _sqlx_migrations VALUES (9, 'a', 1), (10, 'b', 1), (11, 'c', 0)");
    expect(await schemaVersion()).toBe(10);
  });
});

describe('the log in the support file', () => {
  it('scrubs lines from the shell again, but leaves the screens’ own lines alone', () => {
    expect(rescrubLine('2026-11-27 14:05:07 -05:00 WARN  [tauri::manager] asset "C:\\Users\\Ashgrove\\x.js" missing')).toBe(
      '2026-11-27 14:05:07 -05:00 WARN  [tauri::manager] asset "[path on C:]" missing',
    );
    const screens = '2026-11-27 14:05:07 -05:00 INFO  [screens] Restore staged for the next start (cases=3)';
    expect(rescrubLine(screens)).toBe(screens);
    expect(rescrubLine('a line in no known shape about "Zebulon"')).toBe('a line in no known shape about "[hidden]"');
  });

  it('keeps only the newest lines', () => {
    const lines = Array.from({ length: MAX_LOG_LINES + 50 }, (_, i) => `line ${i}`);
    const kept = lastLines(['', ...lines, '']);
    expect(kept).toHaveLength(MAX_LOG_LINES);
    expect(kept[kept.length - 1]).toBe(`line ${MAX_LOG_LINES + 49}`);
    expect(lastLines(['x'.repeat(150_000), 'y'.repeat(150_000)])).toEqual(['y'.repeat(150_000)]);
  });

  it('names the Windows version', () => {
    expect(windowsName('Windows', '15.0.0')).toBe('Windows 11 (platform 15.0.0)');
    expect(windowsName('Windows', '10.0.0')).toBe('Windows 10 (platform 10.0.0)');
    expect(windowsName('Windows', '0.3.0')).toBe('Windows 8.1 or older (platform 0.3.0)');
    expect(windowsName('Linux', '6.1')).toBe('Linux 6.1');
  });
});
