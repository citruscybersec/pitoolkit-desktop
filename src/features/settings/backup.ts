// Backing up the database to a folder the PI chooses. Backups are made only
// when the PI asks: the app never makes a copy by itself.
//
// One statement does the work: `VACUUM INTO $1`, which makes SQLite write a
// complete, consistent copy of the database to a new file. It fails if the
// file already exists. The folder is normally on the network drive, so being
// unable to reach it is expected and is reported calmly, never thrown at the
// rest of the app.
//
// Not yet run against the desktop database on Windows: see the report for
// what has and has not been checked.

import { getDb } from '../../lib/db';
import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { folderExists } from '../../lib/files';
import { removeBackupKeyFile, writeBackupKeyFile } from '../../lib/lock';
import { BACKUP_FOLDER, LAST_BACKUP_AT, getSetting, setSetting } from '../../lib/settings';

const HOUR_MS = 60 * 60 * 1000;
/** A backup older than this makes the Settings screen warn. */
export const STALE_BACKUP_AFTER_MS = 7 * 24 * HOUR_MS;

/** A backup that did not happen. The message is ready to show. */
export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

export interface BackupResult {
  /** Full path of the file that was written. */
  path: string;
  fileName: string;
  folder: string;
  /** The time stored in `last_backup_at`. */
  at: Date;
  /** True in the browser preview, where the copy is made in memory and no file reaches a disk. */
  inMemoryOnly: boolean;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `pitoolkit-backup-2026-11-27-140507.db`, from the computer's local time. */
export function backupFileName(now: Date): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `pitoolkit-backup-${date}-${time}.db`;
}

/**
 * Puts a file name inside a folder. Uses a backslash when the folder path
 * contains one (`Z:\Backups`, `\\server\share\folder`), otherwise a forward
 * slash, and never doubles a separator the folder already ends with.
 */
export function joinBackupPath(folder: string, fileName: string): string {
  const trimmed = folder.trim();
  const separator = trimmed.includes('\\') ? '\\' : '/';
  return `${trimmed.replace(/[\\/]+$/, '')}${separator}${fileName}`;
}

function parseTime(value: string | null): number | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * How long ago the last backup was, in milliseconds, or `null` when there is
 * none or its time cannot be read. A time in the future (the clock was set
 * back) is also treated as unknown, so it never hides a missing backup.
 */
export function backupAgeMs(lastBackupAt: string | null, now: Date): number | null {
  const ms = parseTime(lastBackupAt);
  if (ms === null) return null;
  const age = now.getTime() - ms;
  return age < 0 ? null : age;
}

/** True when the Settings screen should warn that the last backup is old (over 7 days) or missing. */
export function isBackupStale(lastBackupAt: string | null, now: Date): boolean {
  const age = backupAgeMs(lastBackupAt, now);
  return age === null || age > STALE_BACKUP_AFTER_MS;
}

let running = false;

/**
 * Writes a copy of the database into the backup folder and records the
 * time. Throws `BackupError` with a plain message when it cannot. The time
 * is only stored after the copy was written, so a failure leaves
 * `last_backup_at` as it was.
 */
export async function runBackup(now: Date = new Date()): Promise<BackupResult> {
  if (running) throw new BackupError('A backup is already being made. Wait for it to finish.');
  running = true;
  try {
    return await makeBackup(now);
  } finally {
    running = false;
  }
}

async function makeBackup(now: Date): Promise<BackupResult> {
  let folder: string;
  try {
    folder = ((await getSetting(BACKUP_FOLDER)) ?? '').trim();
  } catch (error) {
    throw new BackupError(`The backup folder setting could not be read. ${errorMessage(error)}`);
  }
  if (folder === '') throw new BackupError('Choose a backup folder first.');

  if (!(await folderExists(folder))) {
    throw new BackupError(
      `The backup folder "${folder}" cannot be reached. If it is on a network drive, check that you are in the office or connected by VPN, then try again.`,
    );
  }

  const fileName = backupFileName(now);
  const path = joinBackupPath(folder, fileName);
  // While the records are protected, the copy is protected by the same key,
  // and the key file goes beside it first. Without a password: nothing.
  let keyFileWritten = false;
  try {
    keyFileWritten = await writeBackupKeyFile(path);
  } catch (error) {
    throw new BackupError(`The backup could not be made, because its key file could not be written. Nothing was copied. ${errorMessage(error)}`);
  }
  try {
    const db = await getDb();
    await db.execute('VACUUM INTO $1', [path]);
  } catch (error) {
    if (keyFileWritten) await removeBackupKeyFile(path);
    const detail = errorMessage(error);
    if (/already exists/i.test(detail)) {
      throw new BackupError(
        `A backup named "${fileName}" already exists, because one was made in this same second. Wait a moment and try again. Nothing was changed.`,
      );
    }
    throw new BackupError(
      `The backup could not be written to "${folder}". If it is on a network drive, check that the drive is connected. ` +
        `If an unfinished file named "${fileName}" is there, it is not a good backup and can be deleted by hand. (${detail})`,
    );
  }

  try {
    await setSetting(LAST_BACKUP_AT, now.toISOString());
  } catch (error) {
    throw new BackupError(
      `The backup was written to "${path}", but the time could not be recorded, so this screen may still show an older backup. ${errorMessage(error)}`,
    );
  }
  return { path, fileName, folder, at: now, inMemoryOnly: !insideApp };
}
