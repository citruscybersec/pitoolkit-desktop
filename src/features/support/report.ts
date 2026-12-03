// The support file: a plain-text summary the PI can read in full and then
// choose to send to whoever supports PIToolkit.
//
// What it holds: versions; which settings are filled in (yes or no, never
// the value, except the app's own version-like values); which drive or share
// each stored folder is on and whether it can be reached; counts of records
// per table; the last backup time; the recent log. What it never holds: case
// titles, names, notes, amounts, file or folder names, or setting values.
//
// Each part is gathered on its own. A part that cannot be read (the database
// would not open, say) says "not available" and the rest is still written.

import { folderExists, getStartupReport, unreachableFolders, type StartupReport } from '../../lib/files';
import { currentLockStatus, lockState, type LockStatus } from '../../lib/lock';
import { localStamp, locationOf } from '../../lib/log';
import {
  BACKUP_FOLDER,
  BUSINESS_ADDRESS,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  BUSINESS_PHONE,
  DEFAULT_HOURLY_RATE_CENTS,
  DEFAULT_PARENT_FOLDER,
  DEFAULT_SERVICE_FEE_CENTS,
  INVESTIGATOR_NAME,
  INVOICE_NEXT_NUMBER,
  INVOICE_PREFIX,
  LAST_BACKUP_AT,
  LICENSE_NUMBER,
  TEMPLATES_FOLDER,
  getSetting,
  type SettingKey,
} from '../../lib/settings';
import { WHATS_NEW_LAST_SEEN } from '../whatsnew/repo';
import { caseFolders, countRecords, schemaVersion, type TableCount } from './repo';
import { operatingSystem, recentLog, webviewVersion, type RecentLog } from './system';

export const NOT_AVAILABLE = 'not available';

/** A part that could not be read. */
export type Part<T> = { ok: true; value: T } | { ok: false };

export interface FolderCheck {
  label: string;
  /** `null` when the setting is not filled in. */
  location: string | null;
  reachable: boolean | null;
}

export interface CaseFolderGroup {
  /** `Z:`, `\\server\share`, or `elsewhere`. */
  location: string;
  cases: number;
  unreachable: number;
  unknown: number;
}

export interface SupportFacts {
  madeAt: Date;
  appVersion: string;
  system: string | null;
  webview: string | null;
  startup: Part<StartupReport>;
  /** Where the password stands, in fixed words only. */
  lock: LockStatus;
  schema: Part<number | null>;
  settings: Part<{ label: string; set: boolean; shown?: string }[]>;
  folders: Part<FolderCheck[]>;
  caseFolders: Part<CaseFolderGroup[]>;
  records: Part<TableCount[]>;
  lastBackupAt: Part<string | null>;
  log: RecentLog;
}

/** The settings listed, by label. Values are never read into the file, except a version. */
const SETTINGS: { key: SettingKey; label: string; showVersion?: boolean }[] = [
  { key: BUSINESS_NAME, label: 'Business name' },
  { key: INVESTIGATOR_NAME, label: 'Investigator name' },
  { key: LICENSE_NUMBER, label: 'License number' },
  { key: BUSINESS_ADDRESS, label: 'Business address' },
  { key: BUSINESS_PHONE, label: 'Business phone' },
  { key: BUSINESS_EMAIL, label: 'Business email' },
  { key: DEFAULT_HOURLY_RATE_CENTS, label: 'Default hourly rate' },
  { key: DEFAULT_SERVICE_FEE_CENTS, label: 'Default service fee' },
  { key: INVOICE_PREFIX, label: 'Invoice prefix' },
  { key: INVOICE_NEXT_NUMBER, label: 'Next invoice number' },
  { key: DEFAULT_PARENT_FOLDER, label: 'Where new case folders are made' },
  { key: BACKUP_FOLDER, label: 'Backup folder' },
  { key: TEMPLATES_FOLDER, label: 'Templates folder' },
  { key: LAST_BACKUP_AT, label: 'Last backup time' },
  { key: WHATS_NEW_LAST_SEEN, label: "What's new last shown for", showVersion: true },
];

const STORED_FOLDERS: { key: SettingKey; label: string }[] = [
  { key: BACKUP_FOLDER, label: 'Backup folder' },
  { key: TEMPLATES_FOLDER, label: 'Templates folder' },
  { key: DEFAULT_PARENT_FOLDER, label: 'Where new case folders are made' },
];

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

/** A folder check that gives up after `ms`: an offline network drive can take a long time to answer. */
export async function reachable(path: string, ms = 15_000): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([folderExists(path), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function part<T>(read: () => Promise<T>): Promise<Part<T>> {
  try {
    return { ok: true, value: await read() };
  } catch {
    return { ok: false };
  }
}

async function readSettings() {
  const out: { label: string; set: boolean; shown?: string }[] = [];
  for (const { key, label, showVersion } of SETTINGS) {
    const value = await getSetting(key);
    const set = value !== null && value.trim() !== '';
    out.push({ label, set, shown: showVersion && set && VERSION.test(value!.trim()) ? value!.trim() : undefined });
  }
  return out;
}

async function checkFolders(): Promise<FolderCheck[]> {
  const out: FolderCheck[] = [];
  for (const { key, label } of STORED_FOLDERS) {
    const path = ((await getSetting(key)) ?? '').trim();
    out.push({
      label,
      location: path === '' ? null : (locationOf(path) ?? 'elsewhere'),
      reachable: path === '' ? null : await reachable(path),
    });
  }
  return out;
}

/**
 * The case folders, by drive or share: one call across the app's bridge for
 * all of them, however many cases there are. When it gives no answer within
 * `ms` (an offline network drive can be slow), each folder is counted as not
 * known, as a single folder's check was. When the check cannot be made at all
 * it rejects, and the file says the case folders are not available.
 */
export async function checkCaseFolders(ms = 15_000): Promise<CaseFolderGroup[]> {
  const folders = await caseFolders();
  if (folders.length === 0) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  let unreachable: Set<number> | null;
  try {
    const found = await Promise.race([unreachableFolders(folders), timeout]);
    unreachable = found === null ? null : new Set(found);
  } finally {
    clearTimeout(timer);
  }
  const groups = new Map<string, CaseFolderGroup>();
  folders.forEach((folder, i) => {
    const location = locationOf(folder) ?? 'elsewhere';
    const group = groups.get(location) ?? { location, cases: 0, unreachable: 0, unknown: 0 };
    group.cases += 1;
    if (unreachable === null) group.unknown += 1;
    else if (unreachable.has(i)) group.unreachable += 1;
    groups.set(location, group);
  });
  return [...groups.values()].sort((a, b) => b.cases - a.cases || a.location.localeCompare(b.location));
}

/** Gathers everything for the support file. Never rejects. */
export async function gatherSupportFacts(now: Date = new Date()): Promise<SupportFacts> {
  const lock = currentLockStatus() ?? (await lockState());
  const [system, webview, startup, schema, settings, folders, cases, records, lastBackupAt, log] = await Promise.all([
    operatingSystem(),
    webviewVersion(),
    part(getStartupReport),
    part(schemaVersion),
    part(readSettings),
    part(checkFolders),
    part(checkCaseFolders),
    part(countRecords),
    part(() => getSetting(LAST_BACKUP_AT)),
    recentLog(),
  ]);
  return {
    madeAt: now,
    appVersion: __APP_VERSION__,
    system,
    webview,
    startup,
    lock,
    schema,
    settings,
    folders,
    caseFolders: cases,
    records,
    lastBackupAt,
    log,
  };
}

function startupWords(report: StartupReport, lock: LockStatus): string {
  const { status } = report;
  if (lock.state === 'locked') return 'protected by a password, not opened yet';
  if (lock.state === 'missing') return 'protected by a password, but the records file is not in its place';
  if (lock.state === 'damaged') return 'protected by a password, the password was right, but the records file is damaged';
  let words: string;
  switch (status.state) {
    case 'fresh':
      words = 'no records file yet (a new install, or preview)';
      break;
    case 'current':
      words = `up to date, format ${status.version}`;
      break;
    case 'older':
      words = `format ${status.version}, to be brought up to format ${status.appVersion}`;
      break;
    case 'newer':
      words = `format ${status.version}, from a newer version (this one reads up to ${status.appVersion})`;
      break;
    case 'changed':
      words = `step ${status.version} does not match this version`;
      break;
    case 'unreadable':
      words = 'could not be read';
      break;
  }
  if (report.restore) words += report.restore.outcome === 'applied' ? '; a restore was applied at this start' : '; a waiting restore failed at this start';
  if (report.restorePending) words += '; a restore is still waiting';
  const left = report.workingCopiesLeft ?? 0;
  if (left > 0) words += `; ${left} working ${left === 1 ? 'copy' : 'copies'} left by a stop could not be removed yet`;
  return words;
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

/** The password's state in fixed words: never a key, an ID or anything typed. */
export function passwordWords(lock: LockStatus): string[] {
  if (lock.state === 'not-available') return ['protected: not available in this build'];
  const on = lock.state !== 'off';
  const lines = [`protected: ${yesNo(on)}`];
  if (on) {
    lines.push(`key file: ${lock.keyFile ?? 'ok'}`);
    lines.push(`opened: ${yesNo(lock.state === 'unlocked')}`);
    if (lock.state === 'missing') lines.push('records file: not in its place');
    if (lock.state === 'damaged') lines.push('records file: damaged');
  }
  return lines;
}

function lastBackupWords(value: string | null, now: Date): string {
  if (value === null || value.trim() === '') return 'none recorded';
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return 'recorded, but the time cannot be read';
  const days = Math.floor((now.getTime() - ms) / (24 * 60 * 60 * 1000));
  const age = days < 0 ? 'in the future: the clock may have been changed' : days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`;
  return `${localStamp(new Date(ms))} (${age})`;
}

/** The text of the support file, with Windows line endings so Notepad shows it properly. */
export function buildSupportText(facts: SupportFacts): string {
  const lines: string[] = [];
  const heading = (title: string) => lines.push('', `== ${title}`);

  lines.push('PIToolkit support file', `Made ${localStamp(facts.madeAt)}`, '');
  lines.push(
    'This file helps whoever supports PIToolkit find out what went wrong. It holds the',
    "app's versions, which settings are filled in (not what they say), whether saved",
    'folders can be reached (only the drive or network share is shown), how many records',
    "of each kind there are, the last backup time and the app's recent log. It holds no",
    'case titles, names, notes, amounts, file names or folder names. The log keeps the',
    'wording of database commands, never the values in them. PIToolkit never sends this',
    'file anywhere: you decide who gets it.',
  );

  heading('Versions');
  lines.push(`PIToolkit: ${facts.appVersion}`);
  lines.push(`System: ${facts.system ?? NOT_AVAILABLE}`);
  lines.push(`WebView: ${facts.webview ?? NOT_AVAILABLE}`);
  lines.push(`Records at start-up: ${facts.startup.ok ? startupWords(facts.startup.value, facts.lock) : NOT_AVAILABLE}`);
  lines.push(
    `Records format now: ${
      facts.schema.ok ? (facts.schema.value === null ? 'not recorded (preview applies every step without recording them)' : String(facts.schema.value)) : NOT_AVAILABLE
    }`,
  );

  heading('Password');
  lines.push(...passwordWords(facts.lock));

  heading('Settings filled in (values are not included)');
  if (facts.settings.ok) {
    for (const setting of facts.settings.value) {
      lines.push(`${setting.label}: ${setting.shown ?? yesNo(setting.set)}`);
    }
  } else {
    lines.push(`Settings: ${NOT_AVAILABLE}`);
  }

  heading('Folders (drive or share only)');
  if (facts.folders.ok) {
    for (const folder of facts.folders.value) {
      if (folder.location === null) lines.push(`${folder.label}: not set`);
      else {
        const state = folder.reachable === null ? 'not known (the check took too long)' : folder.reachable ? 'can be reached' : 'cannot be reached';
        lines.push(`${folder.label}: on ${folder.location}, ${state}`);
      }
    }
  } else {
    lines.push(`Saved folders: ${NOT_AVAILABLE}`);
  }
  if (facts.caseFolders.ok) {
    if (facts.caseFolders.value.length === 0) lines.push('Case folders: no cases');
    for (const group of facts.caseFolders.value) {
      const problems = [
        group.unreachable > 0 ? `${group.unreachable} cannot be reached` : '',
        group.unknown > 0 ? `${group.unknown} not known (the check took too long)` : '',
      ].filter((text) => text !== '');
      lines.push(
        `Case folders on ${group.location}: ${group.cases} case${group.cases === 1 ? '' : 's'}, ${
          problems.length > 0 ? problems.join(', ') : 'all can be reached'
        }`,
      );
    }
  } else {
    lines.push(`Case folders: ${NOT_AVAILABLE}`);
  }

  heading('Records (how many of each kind)');
  if (facts.records.ok) {
    for (const { table, rows } of facts.records.value) lines.push(`${table}: ${rows}`);
  } else {
    lines.push(`Records: ${NOT_AVAILABLE}`);
  }

  heading('Backup');
  lines.push(`Last backup: ${facts.lastBackupAt.ok ? lastBackupWords(facts.lastBackupAt.value, facts.madeAt) : NOT_AVAILABLE}`);

  heading('Recent log (newest last, up to the last 1,000 lines)');
  if (facts.log.note) lines.push(facts.log.note);
  if (facts.log.source === 'session' && !facts.log.note) lines.push('Preview has no log file; these are the lines from this session.');
  if (facts.log.lines.length === 0) lines.push('(nothing logged)');
  lines.push(...facts.log.lines);
  lines.push('', '== End of the support file');

  return `${lines.join('\r\n')}\r\n`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `PIToolkit support 2026-11-27 1405.txt`, from the local time. */
export function supportFileName(now: Date): string {
  return `PIToolkit support ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}.txt`;
}
