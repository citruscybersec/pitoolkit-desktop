import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDb } from '../../lib/db';
import { registerPreviewFolder } from '../../lib/files';
import { BACKUP_FOLDER, BUSINESS_NAME, LAST_BACKUP_AT, getSetting, setSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { createRegistry } from '../../app/registry';
import * as backupModule from './backup';
import { BackupError, backupFileName, isBackupStale, joinBackupPath, runBackup } from './backup';
import { feature } from './index';

const HOUR = 3600_000;
const at = new Date(2026, 10, 27, 14, 5, 7); // local time

beforeEach(async () => {
  await createTestDb();
});

describe('joinBackupPath', () => {
  it('uses a backslash for Windows drive paths, with or without a trailing separator', () => {
    expect(joinBackupPath('Z:\\Backups', 'a.db')).toBe('Z:\\Backups\\a.db');
    expect(joinBackupPath('Z:\\Backups\\', 'a.db')).toBe('Z:\\Backups\\a.db');
    expect(joinBackupPath('Z:\\', 'a.db')).toBe('Z:\\a.db');
  });
  it('keeps the leading double backslash of a UNC path', () => {
    expect(joinBackupPath('\\\\server\\share\\folder', 'a.db')).toBe('\\\\server\\share\\folder\\a.db');
    expect(joinBackupPath('\\\\server\\share\\folder\\', 'a.db')).toBe('\\\\server\\share\\folder\\a.db');
  });
  it('uses a forward slash when the folder has no backslash', () => {
    expect(joinBackupPath('/mnt/backups', 'a.db')).toBe('/mnt/backups/a.db');
    expect(joinBackupPath('/mnt/backups/', 'a.db')).toBe('/mnt/backups/a.db');
  });
  it('does not double several trailing separators or keep stray spaces', () => {
    expect(joinBackupPath('  Z:\\Backups\\\\  ', 'a.db')).toBe('Z:\\Backups\\a.db');
  });
});

describe('backupFileName', () => {
  it('uses local date and time, zero padded', () => {
    expect(backupFileName(at)).toBe('pitoolkit-backup-2026-11-27-140507.db');
    expect(backupFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('pitoolkit-backup-2026-01-02-030405.db');
  });
});

describe('the 7-day rule', () => {
  const now = new Date('2026-11-27T12:00:00.000Z');
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it('treats an unreadable time or a time in the future as no backup', () => {
    expect(isBackupStale('not a date', now)).toBe(true);
    expect(isBackupStale(ago(-HOUR), now)).toBe(true);
  });
  it('is stale only after more than 7 days, or with no backup', () => {
    expect(isBackupStale(ago(7 * 24 * HOUR), now)).toBe(false);
    expect(isBackupStale(ago(7 * 24 * HOUR + 1), now)).toBe(true);
    expect(isBackupStale(null, now)).toBe(true);
  });
});

// The in-memory engine's virtual file system outlives each test database, so
// every test gets a folder of its own.
let folderCounter = 0;
let currentFolder = '';
async function setUpFolder() {
  const folder = `Z:\\Backups${(folderCounter += 1)}`;
  currentFolder = folder;
  registerPreviewFolder(folder);
  await setSetting(BACKUP_FOLDER, folder);
}

describe('runBackup', () => {
  it('writes the backup and stores the time as UTC ISO', async () => {
    await setUpFolder();
    const result = await runBackup(at);
    expect(result.path).toBe(`${currentFolder}\\pitoolkit-backup-2026-11-27-140507.db`);
    expect(await getSetting(LAST_BACKUP_AT)).toBe(at.toISOString());
  });

  it('runs VACUUM INTO with the full path as the only parameter', async () => {
    await setUpFolder();
    const db = await getDb();
    const spy = vi.spyOn(db, 'execute');
    await runBackup(at);
    expect(spy).toHaveBeenCalledWith('VACUUM INTO $1', [`${currentFolder}\\pitoolkit-backup-2026-11-27-140507.db`]);
  });

  it('produces a copy holding the same rows (read back through the in-memory engine)', async () => {
    await setUpFolder();
    const db = await getDb();
    await setSetting(BUSINESS_NAME, 'Northgate Investigations');
    await db.execute("INSERT INTO contacts (name, kind) VALUES ('Dana Whitfield', 'person')");
    const original = await db.select('SELECT key, value FROM main.settings ORDER BY key');
    const result = await runBackup(at);
    // The in-memory engine keeps the copy in its own virtual file system, so
    // attach it by path to read it back.
    await db.execute('ATTACH DATABASE $1 AS bk', [result.path]);
    // The copy is a snapshot taken before last_backup_at was written.
    expect(await db.select('SELECT key, value FROM bk.settings ORDER BY key')).toEqual(original);
    expect(await db.select('SELECT name FROM bk.contacts')).toEqual([{ name: 'Dana Whitfield' }]);
  });

  it('refuses with a plain message when no folder is set', async () => {
    await expect(runBackup(at)).rejects.toThrow(/Choose a backup folder/);
    expect(await getSetting(LAST_BACKUP_AT)).toBeNull();
  });

  it('says the drive cannot be reached and leaves last_backup_at unchanged', async () => {
    await setSetting(BACKUP_FOLDER, '\\\\synology\\share\\not-connected');
    await setSetting(LAST_BACKUP_AT, '2026-11-01T08:00:00.000Z');
    const error = await runBackup(at).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackupError);
    expect((error as Error).message).toMatch(/cannot be reached.*network drive/s);
    expect(await getSetting(LAST_BACKUP_AT)).toBe('2026-11-01T08:00:00.000Z');
  });

  it('a copy that fails half-way reports it and leaves last_backup_at unchanged', async () => {
    await setUpFolder();
    await setSetting(LAST_BACKUP_AT, '2026-11-01T08:00:00.000Z');
    const db = await getDb();
    vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('disk I/O error'));
    const error = (await runBackup(at).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(BackupError);
    expect(error.message).toMatch(/could not be written/);
    expect(error.message).toContain('pitoolkit-backup-2026-11-27-140507.db');
    expect(error.message).toMatch(/can be deleted by hand/);
    expect(await getSetting(LAST_BACKUP_AT)).toBe('2026-11-01T08:00:00.000Z');
  });

  it('two backups in the same second give a plain message and keep the first time', async () => {
    await setUpFolder();
    await runBackup(at);
    const later = new Date(at.getTime() + 400); // same second
    const error = (await runBackup(later).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(BackupError);
    expect(error.message).toMatch(/same second/);
    expect(await getSetting(LAST_BACKUP_AT)).toBe(at.toISOString());
    // A second later it works.
    await expect(runBackup(new Date(at.getTime() + 1000))).resolves.toBeDefined();
  });

  it('says so when the copy was written but its time could not be stored', async () => {
    await setUpFolder();
    const db = await getDb();
    const real = db.execute.bind(db);
    vi.spyOn(db, 'execute').mockImplementation((sql, params) =>
      sql.includes('INSERT INTO settings') ? Promise.reject(new Error('database is locked')) : real(sql, params),
    );
    await expect(runBackup(at)).rejects.toThrow(/was written to .* but the time could not be recorded/);
  });

  it('does not start a second backup while one is running', async () => {
    await setUpFolder();
    const first = runBackup(at);
    await expect(runBackup(new Date(at.getTime() + 5000))).rejects.toThrow(/already being made/);
    await first;
  });
});

describe('backups are made by hand only', () => {
  it('settings has no start-up work, and nothing else backs up when the app opens', async () => {
    await setUpFolder();
    await setSetting(LAST_BACKUP_AT, '2026-01-01T00:00:00.000Z'); // long overdue
    expect(feature.onAppStart).toBeUndefined();
    const features = Object.values(
      import.meta.glob<{ feature: import('../../shared/feature').FeatureModule }>('/src/features/*/index.ts', { eager: true }),
    ).map((m) => m.feature);
    await createRegistry(features).runAppStartHooks();
    expect(await getSetting(LAST_BACKUP_AT)).toBe('2026-01-01T00:00:00.000Z');
  });

  it('offers no automatic backup to call', () => {
    expect(Object.keys(backupModule).filter((name) => /auto/i.test(name))).toEqual([]);
  });
});
