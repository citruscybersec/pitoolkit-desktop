// Case folders on disk: the only way the screens touch files.
//
// In the installed app each call goes to the Rust side (`crates/casefiles`),
// which never overwrites, moves or deletes a file. In a browser the folders
// are simulated in memory, so screens can be reviewed without the app.
//
// Any call can fail because the folder cannot be reached (a network drive
// that is offline). Failures are thrown as `Error`s whose message says what
// happened and what to do, ready to show.

import { invoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

import { insideApp } from './env';
import { toError } from './errors';
import { getAppFolders, pickerStartFor, PREVIEW_DOCUMENTS_FOLDER } from './folders';
import { describeError, locationOf as locationOfPath, log } from './log';

/** A file that was written into a case folder. */
export interface SavedFile {
  /** The name it was saved under, which may differ from the original (`Complaint (2).pdf`). */
  name: string;
  /** Full path on disk. */
  path: string;
  size: number;
}

/** One entry in a case folder listing. */
export interface FileEntry {
  name: string;
  size: number;
  /** Last modified, in milliseconds since 1970 (0 if unknown). */
  modifiedMs: number;
  isDir: boolean;
}

/**
 * Where a picker opens: `startIn`, or the Documents folder when there is no
 * `startIn` or it is one of the app's own folders. Never the program folder,
 * where Windows would otherwise open it.
 */
async function startFolder(startIn: string | undefined): Promise<string | undefined> {
  return pickerStartFor(startIn, await getAppFolders());
}

/**
 * Asks the PI to choose a folder. Resolves to `null` if they cancel. With no
 * `startIn`, the picker opens in the Documents folder.
 */
export function pickFolder(title: string, startIn?: string): Promise<string | null> {
  return logged('pickFolder', async () => {
    if (!insideApp) return preview.pickFolder();
    try {
      const chosen = await open({ directory: true, multiple: false, title, defaultPath: await startFolder(startIn) });
      return typeof chosen === 'string' ? chosen : null;
    } catch (error) {
      throw toError(error);
    }
  });
}

/** Asks the PI to choose one or more files. Resolves to `[]` if they cancel. */
export function pickFiles(title: string, startIn?: string): Promise<string[]> {
  return logged('pickFiles', async () => {
    if (!insideApp) return preview.pickFiles();
    try {
      const chosen = await open({ directory: false, multiple: true, title, defaultPath: await startFolder(startIn) });
      if (chosen === null) return [];
      return Array.isArray(chosen) ? chosen : [chosen];
    } catch (error) {
      throw toError(error);
    }
  });
}

/**
 * Creates a new folder named after `name` (made safe for Windows) inside
 * `parent` and returns its full path. Fails if that folder already exists.
 */
export function createCaseFolder(parent: string, name: string): Promise<string> {
  return logged(
    'createCaseFolder',
    () => (!insideApp ? preview.createCaseFolder(parent, name) : call<string>('create_case_folder', { parent, name })),
    () => log.info('A folder was created', { on: locationOf(parent) }),
  );
}

/**
 * Creates a new folder named after `name` (made safe for Windows) inside
 * `parent`, which is a case folder or one of its subfolders, and returns its
 * full path. Fails if something of that name is already there.
 */
export function createSubfolder(parent: string, name: string): Promise<string> {
  return logged(
    'createSubfolder',
    () => (!insideApp ? preview.createSubfolder(parent, name) : call<string>('create_subfolder', { parent, name })),
    () => log.info('A folder was created inside a case folder', { on: locationOf(parent) }),
  );
}

/** Whether a folder can be reached right now. Never throws. */
export async function folderExists(path: string): Promise<boolean> {
  if (!insideApp) return preview.folderExists(path);
  try {
    return await invoke<boolean>('folder_exists', { path });
  } catch {
    return false;
  }
}

/**
 * Of `paths`, the places in the list (from 0) of the folders that cannot be
 * reached right now: one call across the app's bridge for the whole list,
 * however long, answered with only the few that cannot be reached. Each
 * drive or share is looked at once first, and a path given twice once.
 * Rejects when the check itself could not be made.
 */
export function unreachableFolders(paths: readonly string[]): Promise<number[]> {
  return logged(
    'unreachableFolders',
    async () => {
      if (paths.length === 0) return [];
      if (!insideApp) {
        const reached = await Promise.all(paths.map((path) => preview.folderExists(path)));
        return reached.flatMap((ok, at) => (ok ? [] : [at]));
      }
      return call<number[]>('unreachable_folders', { paths: [...paths] });
    },
    (unreachable) => log.info('Folders checked', { folders: paths.length, unreachable: unreachable.length }),
  );
}

/** Saves bytes into a case folder under a safe, unused name. */
export function saveDroppedFile(folder: string, name: string, bytes: Uint8Array): Promise<SavedFile> {
  return logged(
    'saveDroppedFile',
    () => {
      if (!insideApp) return preview.save(folder, name, bytes);
      // The bytes go as the raw request body, which avoids turning a large
      // attachment into JSON. Headers only carry plain ASCII, so the folder and
      // name are encoded.
      return call<SavedFile>('save_dropped_file', bytes, {
        headers: {
          'x-case-folder': encodeURIComponent(folder),
          'x-file-name': encodeURIComponent(name),
        },
      });
    },
    // Documents, exports and support files are all saved this way; the type tells them apart.
    (saved) => log.info('A file was saved', { type: fileType(saved.name), bytes: saved.size, on: locationOf(folder) }),
  );
}

/** Copies files (full paths, from `pickFiles`) into a case folder. Originals stay where they are. */
export function copyFilesIntoCase(folder: string, paths: string[]): Promise<SavedFile[]> {
  return logged(
    'copyFilesIntoCase',
    () => (!insideApp ? preview.copy(folder, paths) : call<SavedFile[]>('copy_files_into_case', { folder, paths })),
    (saved) => log.info('Files were copied into a folder', { files: saved.length, on: locationOf(folder) }),
  );
}

/** Lists what is in a case folder, newest first. */
export function listCaseFiles(folder: string): Promise<FileEntry[]> {
  return logged('listCaseFiles', () => (!insideApp ? preview.list(folder) : call<FileEntry[]>('list_case_files', { folder })));
}

/** How far `listCaseFilesDeep` looks: this many folders below the case folder, and this many files in all. */
export const DEEP_LISTING_DEPTH = 6;
export const DEEP_LISTING_FILES = 5000;

/** Every file in a case folder and its subfolders. */
export interface DeepListing {
  /**
   * Files only, no folders. `name` is from the case folder, with the
   * subfolders in front (`Court documents\Complaint.pdf`), so
   * `caseFilePath(folder, name)` is the file.
   */
  files: FileEntry[];
  /** True when some of the folder was not looked at: it is deeper or larger than the limits, or a subfolder could not be read. */
  incomplete: boolean;
}

/**
 * Lists the files in a case folder and in its subfolders, for screens that
 * refer to a file wherever it is in the case (evidence). Top-level files come
 * first, then each subfolder in name order. Throws only if the case folder
 * itself cannot be read; a subfolder that cannot be read is left out and the
 * result is marked incomplete.
 */
export async function listCaseFilesDeep(folder: string): Promise<DeepListing> {
  const separator = folder.includes('\\') || !folder.includes('/') ? '\\' : '/';
  const files: FileEntry[] = [];
  let incomplete = false;
  // Breadth first, so the limit on files cuts off the deepest folders and not the nearest.
  let level: { path: string; prefix: string; entries: FileEntry[] }[] = [
    { path: folder, prefix: '', entries: await listCaseFiles(folder) },
  ];
  for (let depth = 0; level.length > 0; depth += 1) {
    const next: { path: string; prefix: string }[] = [];
    for (const here of level) {
      const sorted = [...here.entries].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      for (const entry of sorted) {
        if (entry.isDir) {
          next.push({ path: joinPath(here.path, entry.name), prefix: `${here.prefix}${entry.name}${separator}` });
        } else if (files.length < DEEP_LISTING_FILES) {
          files.push({ ...entry, name: `${here.prefix}${entry.name}` });
        } else {
          incomplete = true;
        }
      }
    }
    if (next.length > 0 && (depth + 1 > DEEP_LISTING_DEPTH || files.length >= DEEP_LISTING_FILES)) {
      incomplete = true;
      break;
    }
    const listed = await Promise.all(
      next.map(async (sub) => {
        try {
          return { ...sub, entries: await listCaseFiles(sub.path) };
        } catch {
          incomplete = true;
          return null;
        }
      }),
    );
    level = listed.filter((sub) => sub !== null);
  }
  return { files, incomplete };
}

/** Opens a folder in File Explorer. */
export function openFolder(path: string): Promise<void> {
  return logged('openFolder', () => (!insideApp ? preview.openFolder() : call<void>('open_folder', { path })));
}

/**
 * Reads a whole file, such as a Word template or a saved email. Refuses a
 * folder, a missing file and a file larger than 150 MB (`MAX_READ_BYTES`).
 */
export function readFile(path: string): Promise<Uint8Array> {
  return logged('readFile', async () => {
    if (!insideApp) return preview.read(path);
    // The desktop sends the bytes as a raw response, which arrives as an ArrayBuffer.
    const bytes = await call<ArrayBuffer | number[]>('read_file', { path });
    return bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : Uint8Array.from(bytes);
  });
}

/** The largest file `readFile` reads. Matches `MAX_READ_BYTES` in crates/casefiles. */
export const MAX_READ_BYTES = 150 * 1024 * 1024;

/**
 * What happened when the PI asked to open a file: it was opened; it is a web
 * page, so nothing happened until they confirm (`webPageConfirmed`); or it is
 * a kind of file that could run a program, which the app never opens.
 */
export type OpenOutcome = 'opened' | 'askFirst' | 'refused';

/**
 * Opens a file in its usual program, as a double-click in File Explorer
 * would. The desktop decides what may open (`decide_open` in
 * crates/casefiles): programs, scripts, shortcuts and unknown kinds never
 * do, and web pages only once `webPageConfirmed` is true.
 */
export function openFile(path: string, options: { webPageConfirmed?: boolean } = {}): Promise<OpenOutcome> {
  const webPageConfirmed = options.webPageConfirmed === true;
  return logged(
    'openFile',
    () =>
      !insideApp ? preview.openFile(path, webPageConfirmed) : call<OpenOutcome>('open_file', { path, webPageConfirmed }),
    (outcome) => log.info('A file was asked to open', { type: fileType(path), outcome }),
  );
}

/** The full path of `name` inside `folder`, with the folder's own separator. */
export function caseFilePath(folder: string, name: string): string {
  return joinPath(folder, name);
}

/**
 * Preview's copy of `open_kind_for_name` in crates/casefiles, so preview can
 * show the same messages. The installed app never uses it: the desktop
 * decides. A test checks the lists match the Rust ones.
 */
export const OPEN_WITHOUT_ASKING: readonly string[] = [
  'doc', 'docx', 'dot', 'dotx', 'odt', 'rtf', 'txt', 'text', 'log', 'md', 'pdf', 'wpd', 'pages',
  'xls', 'xlsx', 'xlt', 'xltx', 'ods', 'csv', 'tsv', 'numbers', 'ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx',
  'odp', 'key',
  'jpg', 'jpeg', 'jfif', 'jpe', 'png', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'webp', 'avif', 'dng',
  'cr2', 'cr3', 'nef', 'arw', 'orf', 'raf', 'rw2',
  'mp4', 'm4v', 'mov', 'avi', 'wmv', 'mkv', 'mpg', 'mpeg', '3gp', '3g2', 'webm', 'mts', 'm2ts', 'flv', 'asf',
  'vob',
  'mp3', 'wav', 'm4a', 'wma', 'aac', 'flac', 'ogg', 'oga', 'opus', 'amr', 'aif', 'aiff',
  'msg', 'eml', 'vcf', 'ics',
  'zip', '7z', 'rar',
];
export const OPEN_AFTER_ASKING: readonly string[] = ['htm', 'html', 'xht', 'xhtml', 'mht', 'mhtml', 'svg', 'xml'];

const INVISIBLE_FORMAT = /[\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB]/;

/** Preview only: mirrors `open_kind_for_name` in crates/casefiles. */
export function previewOpenKind(name: string): 'open' | 'askFirst' | 'refuse' {
  if (
    name === '' ||
    /[. ]$/.test(name) ||
    /[:/\\"<>|?*\u0000-\u001f\u007f-\u009f]/.test(name) ||
    INVISIBLE_FORMAT.test(name)
  ) {
    return 'refuse';
  }
  const dot = name.lastIndexOf('.');
  if (dot === -1) return 'refuse';
  const extension = name.slice(dot + 1);
  if (extension === '' || !/^[\x00-\x7f]+$/.test(extension)) return 'refuse';
  const lower = extension.toLowerCase();
  if (OPEN_WITHOUT_ASKING.includes(lower)) return 'open';
  if (OPEN_AFTER_ASKING.includes(lower)) return 'askFirst';
  return 'refuse';
}

// ---------------------------------------------------------------------------
// The records database file: the start-up check, restore, and copies. In the
// installed app each call goes to `crates/dbfiles`. Preview has no database
// file, so its status is "fresh" and restoring explains it is not available,
// unless the address asks to simulate a state (`?simulate=…`, see
// `previewSimulation`) so the screens can be reviewed.

/** The state of the records database at start-up, before anything opens it. */
export type DatabaseStatus =
  | { state: 'fresh' }
  | { state: 'current'; version: number }
  | { state: 'older'; version: number; appVersion: number }
  | { state: 'newer'; version: number; appVersion: number }
  | { state: 'changed'; version: number }
  | { state: 'unreadable'; message: string };

/** What happened at this start to a restore that was waiting. */
export type RestoreOutcome =
  | { outcome: 'applied'; backup: string; keptAs: string | null; folder: string }
  | { outcome: 'failed'; backup: string; message: string; folder: string };

/**
 * A restore that stopped part-way: the records are not in `pitoolkit.db` but
 * in a kept file, in the restored copy waiting to go in, or both. The app
 * must not open (it would make a new, empty database) until one is put in place.
 */
export interface UnfinishedRestore {
  /** The kept file holding the records from before the restore, which can be put back. */
  kept: string | null;
  /** The restored records are waiting, so the restore can be finished. */
  canFinish: boolean;
}

export interface StartupReport {
  status: DatabaseStatus;
  restore: RestoreOutcome | null;
  /** A restore is still waiting for the next start (it failed at this one). */
  restorePending: boolean;
  /** A restore that stopped part-way, or `null`. */
  unfinished: UnfinishedRestore | null;
  /**
   * Working copies a stop part-way left in the data folder that are still
   * there (they could not be removed at this start, or the records file is
   * missing). A count only. Missing from older shells and from preview.
   */
  workingCopiesLeft?: number;
  /** The folder the database is kept in. */
  folder: string;
}

/** A database file that passed every check, and what it holds. */
export interface DatabaseInfo {
  fileName: string;
  path: string;
  /** Last modified, in milliseconds since 1970 (0 if unknown). */
  modifiedMs: number;
  size: number;
  schemaVersion: number;
  appSchemaVersion: number;
  cases: number;
  contacts: number;
  invoices: number;
}

/** Why a kept database was kept. */
export type KeptKind = 'beforeRestore' | 'beforeProtection' | 'setAside';

/** A database moved aside by a restore, by setting a password, or by starting again. */
export interface KeptDatabase {
  fileName: string;
  path: string;
  modifiedMs: number;
  size: number;
  /** Missing from versions before the password: then `beforeRestore`. */
  kind?: KeptKind;
  /** Protected by a password (it does not start like plain SQLite). */
  encrypted?: boolean;
  /** A key file is kept beside it. */
  hasKeyFile?: boolean;
}

/**
 * Reads the state of the records database. `recover` is only for the
 * start-up screens, before anything has opened the database: the check may
 * then let SQLite finish a write that was cut off, as it would on opening the
 * file. Without it (the support file) nothing is changed.
 */
export function getStartupReport(options: { recover?: boolean } = {}): Promise<StartupReport> {
  return logged(
    'getStartupReport',
    () =>
      !insideApp
        ? preview.startupReport()
        : call<StartupReport>('startup_report', { recover: options.recover === true }),
    logStartupReport,
  );
}

/** From the start-up screen only: puts a restore that stopped part-way in place, then checks again. */
export function finishRestore(): Promise<StartupReport> {
  return logged('finishRestore', () => (!insideApp ? preview.finishRestore() : call<StartupReport>('finish_restore')));
}

/** From the start-up screen only: gives up a restore that stopped part-way and puts the previous records back. */
export function putBackPreviousRecords(): Promise<StartupReport> {
  return logged('putBackPreviousRecords', () =>
    !insideApp ? preview.putBackPrevious() : call<StartupReport>('put_back_previous'),
  );
}

/** The backup a waiting restore will put in place at the next start, or `null` when none is waiting. */
export function getPendingRestore(): Promise<string | null> {
  return logged('getPendingRestore', () =>
    !insideApp ? preview.pendingRestore() : call<string | null>('pending_restore'),
  );
}

/** Asks the PI to choose one backup file (`.db`). Resolves to `null` if they cancel. */
export function pickBackupFile(title: string, startIn?: string): Promise<string | null> {
  return logged('pickBackupFile', async () => {
    if (!insideApp) return preview.pickBackupFile();
    try {
      const chosen = await open({
        directory: false,
        multiple: false,
        title,
        defaultPath: await startFolder(startIn),
        filters: [{ name: 'PIToolkit backup', extensions: ['db'] }],
      });
      return typeof chosen === 'string' ? chosen : null;
    } catch (error) {
      throw toError(error);
    }
  });
}

/** Checks a backup without changing it, and says what it holds. Throws a plain message if it cannot be restored. */
export function checkBackup(path: string): Promise<DatabaseInfo> {
  return logged('checkBackup', () => (!insideApp ? preview.checkBackup(path) : call<DatabaseInfo>('check_backup', { path })));
}

/**
 * Copies a backup into the app's data folder, checks the copy, and leaves it
 * to replace the records at the next start. The chosen file is not changed.
 */
export function stageRestore(path: string): Promise<DatabaseInfo> {
  return logged(
    'stageRestore',
    () => (!insideApp ? preview.stageRestore(path) : call<DatabaseInfo>('stage_restore', { path })),
    (info) => log.info('Restore staged for the next start', { schemaVersion: info.schemaVersion, cases: info.cases }),
  );
}

/** Gives up a restore that is waiting. The backup it came from is not touched. */
export function cancelRestore(): Promise<void> {
  return logged(
    'cancelRestore',
    () => (!insideApp ? preview.cancelRestore() : call<void>('cancel_restore')),
    () => log.info('Waiting restore cancelled'),
  );
}

/** Closes and reopens the app. */
export function restartApp(): Promise<void> {
  return logged(
    'restartApp',
    () => (!insideApp ? preview.notInPreview() : call<void>('restart_app')),
    () => log.info('Restart requested'),
  );
}

/**
 * Copies the records database into `folder` as `pitoolkit-backup-….db`.
 * Only for start-up, before the database is opened. Never replaces a file.
 */
export function copyDatabaseToFolder(folder: string): Promise<{ path: string; fileName: string }> {
  return logged(
    'copyDatabaseToFolder',
    () =>
      !insideApp
        ? preview.copyDatabase(folder)
        : call<{ path: string; fileName: string }>('copy_database_to_folder', { folder }),
    () => log.info('Copy of the records saved before an update', { on: locationOf(folder) }),
  );
}

/** The databases kept by earlier restores, newest first, and the folder they are in. */
export function listKeptDatabases(): Promise<{ folder: string; files: KeptDatabase[] }> {
  return logged('listKeptDatabases', () =>
    !insideApp ? preview.keptDatabases() : call<{ folder: string; files: KeptDatabase[] }>('list_kept_databases'),
  );
}

/** The states preview can simulate with `?simulate=<name>`, for reviewing the screens. */
export const PREVIEW_SIMULATIONS = [
  'newer',
  'changed',
  'older',
  'unreadable',
  'restored',
  'restored-older',
  'restore-failed',
  'restore-unfinished',
  'restore-unfinished-put-back',
  'restore-waiting',
  'upgrade-failed',
  'restore-check',
  /** The password screen's damaged-records screen, after a restore chosen there did not finish and is still waiting. */
  'locked-damaged-restore-failed',
  /** The password screen's missing-records screen, after a backup restored there did not go in at the restart and is still waiting. */
  'locked-missing-restore-failed',
  'locked-missing-restore-waiting',
  /** The folder new case folders are made in (the folder picker's `Z:\\Cases`) cannot be reached; case folders inside it still can. */
  'storage-offline',
  /** The folder picker is cancelled, as if the PI closed it without choosing. */
  'folder-picker-cancelled',
  /** Saving where new case folders go fails, as a settings write that the database refused would. */
  'case-folder-save-fails',
  /** The Documents folder is not known, as when Windows cannot say where it is. */
  'no-documents-folder',
  /** Making a new folder fails, as a folder Windows refuses to create would. */
  'folder-create-fails',
] as const;
export type PreviewSimulation = (typeof PREVIEW_SIMULATIONS)[number];

/** The state preview was asked to simulate, or `null`. Always `null` inside the installed app. */
export function previewSimulation(): PreviewSimulation | null {
  if (insideApp || typeof window === 'undefined') return null;
  const asked = new URLSearchParams(window.location.search).get('simulate');
  return (PREVIEW_SIMULATIONS as readonly string[]).includes(asked ?? '') ? (asked as PreviewSimulation) : null;
}

// ---------------------------------------------------------------------------
// Logging. Every rejected call above is logged once, by `logged`, with the
// operation's name and the scrubbed message; a file or folder name never is,
// only the drive or share. What each call returns or throws is unchanged.

/** `Z:` or `\\server\share` for a folder, or `elsewhere` when it has neither. Never the folder's name. */
function locationOf(path: string): string {
  return locationOfPath(path) ?? 'elsewhere';
}

/** A file's type for the log: `docx`, `csv`, or `none`. Never its name. */
function fileType(name: string): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(name);
  return match ? match[1].toLowerCase() : 'none';
}

/**
 * Runs `operation`, logs it once if it fails (synchronously or not), and
 * passes its result or its original error through untouched. `onDone` logs
 * a success; a fault in it is ignored.
 */
function logged<T>(operation: string, run: () => Promise<T>, onDone?: (value: T) => void): Promise<T> {
  const failed = (error: unknown) => log.warn('A file call failed', { operation, error: describeError(error) });
  let result: Promise<T>;
  try {
    result = run();
  } catch (error) {
    failed(error);
    throw error;
  }
  return result.then(
    (value) => {
      try {
        onDone?.(value);
      } catch {
        // Logging must not change the result.
      }
      return value;
    },
    (error: unknown) => {
      failed(error);
      throw error;
    },
  );
}

let startupLogged = false;

/**
 * What the start-up check found, and so which start-up screen follows. Paths
 * are left out and the messages scrubbed. Logged at the first check of a
 * session only: the support file asks again, and that is not a new start.
 */
function logStartupReport(report: StartupReport): void {
  if (startupLogged) return;
  startupLogged = true;
  const { status, restore } = report;
  log.info('Start-up check', {
    records: status.state,
    version: 'version' in status ? status.version : undefined,
    appVersion: 'appVersion' in status ? status.appVersion : undefined,
    restore: restore ? restore.outcome : 'none',
    restoreStillWaiting: report.restorePending,
    restoreUnfinished: report.unfinished !== null,
  });
  if (status.state === 'unreadable') log.warn('The records file could not be read at start-up', { error: describeError(status.message) });
  if (restore?.outcome === 'failed') log.warn('The waiting restore failed', { error: describeError(restore.message) });
}

async function call<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  try {
    return await invoke<T>(command, args, options);
  } catch (error) {
    throw toError(error);
  }
}

// ---------------------------------------------------------------------------
// Preview: simulated folders, kept in memory for the life of the page.

/** The folder the preview's folder picker always returns. */
export const PREVIEW_CASES_FOLDER = 'Z:\\Cases';

const unreachable = (path: string) =>
  new Error(
    `The folder "${path}" cannot be reached. If it is on a network drive, check that the drive is connected.`,
  );

/**
 * The name a file or folder gets on disk: mirrors `sanitize_file_name` in
 * crates/casefiles closely enough to check whether a name is taken.
 */
export function safeFileName(name: string): string {
  return safeName(name);
}

/** Mirrors `sanitize_file_name` in crates/casefiles, closely enough for preview. */
function safeName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '');
  return cleaned === '' ? 'untitled' : cleaned;
}

const joinPath = (folder: string, name: string) =>
  `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') || !folder.includes('/') ? '\\' : '/'}${name}`;

const preview = (() => {
  const folders = new Map<string, FileEntry[]>([
    [PREVIEW_CASES_FOLDER, []],
    [PREVIEW_DOCUMENTS_FOLDER, []],
  ]);
  /** The bytes of files saved in this page's life, by full path, so they can be read back. */
  const contents = new Map<string, Uint8Array>();

  const unusedName = (entries: FileEntry[], name: string) => {
    const taken = new Set(entries.map((entry) => entry.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 2; ; n += 1) {
      const candidate = `${stem} (${n})${ext}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  };

  const entriesOf = (folder: string) => {
    const entries = folders.get(folder);
    if (!entries) throw unreachable(folder);
    return entries;
  };

  const add = (folder: string, name: string, size: number, bytes?: Uint8Array): SavedFile => {
    const entries = entriesOf(folder);
    const finalName = unusedName(entries, safeName(name));
    entries.unshift({ name: finalName, size, modifiedMs: Date.now(), isDir: false });
    const path = joinPath(folder, finalName);
    if (bytes) contents.set(path, bytes.slice());
    return { name: finalName, path, size };
  };

  return {
    folders,
    pickFolder: async () => (previewSimulation() === 'folder-picker-cancelled' ? null : PREVIEW_CASES_FOLDER),
    pickFiles: async () => ['C:\\Users\\Preview\\Downloads\\Complaint.pdf'],
    async createCaseFolder(parent: string, name: string) {
      const siblings = entriesOf(parent);
      if (previewSimulation() === 'folder-create-fails') {
        throw new Error(`Windows would not allow writing to "${joinPath(parent, safeName(name))}" (simulated). Check the folder's permissions.`);
      }
      const folderName = safeName(name);
      const path = joinPath(parent, folderName);
      if (folders.has(path)) {
        throw new Error(
          `A folder named "${folderName}" already exists there. Link the existing folder, or change the case title.`,
        );
      }
      folders.set(path, []);
      siblings.unshift({ name: folderName, size: 0, modifiedMs: Date.now(), isDir: true });
      return path;
    },
    async createSubfolder(parent: string, name: string) {
      const siblings = entriesOf(parent);
      if (name.trim() === '') throw new Error('Type a name for the new folder.');
      const folderName = safeName(name);
      if (folderName === 'untitled' && name.trim().toLowerCase() !== 'untitled') {
        throw new Error('That name has no letters or numbers that Windows can use. Type another name.');
      }
      if (siblings.some((entry) => entry.name.toLowerCase() === folderName.toLowerCase())) {
        throw new Error(`"${folderName}" already exists here. Choose another name.`);
      }
      const path = joinPath(parent, folderName);
      folders.set(path, []);
      siblings.unshift({ name: folderName, size: 0, modifiedMs: Date.now(), isDir: true });
      return path;
    },
    folderExists: async (path: string) =>
      folders.has(path) && !(previewSimulation() === 'storage-offline' && path === PREVIEW_CASES_FOLDER),
    save: async (folder: string, name: string, bytes: Uint8Array) => add(folder, name, bytes.byteLength, bytes),
    copy: async (folder: string, paths: string[]) =>
      paths.map((path) => add(folder, path.split(/[\\/]/).pop() ?? 'untitled', 0)),
    list: async (folder: string) => [...entriesOf(folder)],
    async openFolder(): Promise<void> {
      throw new Error('Folders can only be opened from the installed app.');
    },
    async read(path: string): Promise<Uint8Array> {
      const stored = contents.get(path);
      if (stored) return stored.slice();
      const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
      const folder = path.slice(0, cut);
      const name = path.slice(cut + 1);
      const entry = entriesOf(folder).find((e) => e.name === name && !e.isDir);
      if (!entry) throw new Error(`The file "${path}" could not be found. It may have been moved or renamed.`);
      throw new Error(`Preview can only read files saved since this page was opened. "${name}" was not.`);
    },
    async openFile(path: string, webPageConfirmed: boolean): Promise<OpenOutcome> {
      const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
      const folder = path.slice(0, cut);
      const name = path.slice(cut + 1);
      const entry = entriesOf(folder).find((e) => e.name === name);
      if (!entry || entry.isDir) throw new Error(`"${path}" cannot be found. It may have been moved or renamed.`);
      const kind = previewOpenKind(name);
      if (kind === 'refuse') return 'refused';
      if (kind === 'askFirst' && !webPageConfirmed) return 'askFirst';
      throw new Error('Files can only be opened in their usual program from the installed app. Preview runs in a browser.');
    },
    ...previewDatabaseFile(folders),
  };
})();

/** Preview only: the simulated waiting restore was cancelled on this page. */
let previewRestoreCancelled = false;

/** Tests only: preview's waiting restore as a page newly opened has it. */
export function resetPreviewRestoreForTests(): void {
  previewRestoreCancelled = false;
}

/** Preview only: files set aside on this page, listed with the files kept before a restore. */
const previewSetAside: KeptDatabase[] = [];

/**
 * Preview only: lists a file as kept, as the shell does for records it sets
 * aside (starting again without locked records). Does nothing inside the app.
 */
export function addPreviewKeptDatabase(fileName: string, kind: KeptKind = 'setAside'): void {
  if (insideApp || previewSetAside.some((file) => file.fileName === fileName)) return;
  const folder = 'C:\\Users\\Preview\\AppData\\Roaming\\com.pitoolkit.desktop';
  previewSetAside.unshift({
    fileName,
    path: `${folder}\\${fileName}`,
    modifiedMs: Date.now(),
    size: 262_144,
    kind,
    encrypted: kind === 'setAside',
    hasKeyFile: kind === 'setAside',
  });
}

/** Preview's stand-ins for the database-file calls. */
function previewDatabaseFile(folders: Map<string, FileEntry[]>) {
  const APP_VERSION = 10;
  const folder = 'C:\\Users\\Preview\\AppData\\Roaming\\com.pitoolkit.desktop';
  const sampleBackup = 'Z:\\Backups\\pitoolkit-backup-2026-11-20-090000.db';
  const notInPreview = () =>
    new Error(
      'Restoring is only available in the installed app. Preview runs in a browser and has no records file to replace.',
    );
  return {
    async startupReport(): Promise<StartupReport> {
      const base = { restore: null, restorePending: false, unfinished: null, folder };
      const keptAs = 'pitoolkit-before-restore-20261127-140507.db';
      switch (previewSimulation()) {
        case 'restore-unfinished':
          return {
            ...base,
            status: { state: 'fresh' },
            restorePending: true,
            unfinished: { kept: keptAs, canFinish: true },
            restore: {
              outcome: 'failed',
              backup: sampleBackup,
              folder,
              message: `The restore could not be finished (simulated: locked), and putting the current records back did not fully work: "pitoolkit.db" is now named "${keptAs}". Nothing has been deleted. When PIToolkit next opens it offers to finish the restore or to put your previous records back.`,
            },
          };
        case 'restore-unfinished-put-back':
          return { ...base, status: { state: 'fresh' }, unfinished: { kept: keptAs, canFinish: false } };
        case 'newer':
          return { ...base, status: { state: 'newer', version: APP_VERSION + 1, appVersion: APP_VERSION } };
        case 'changed':
          return { ...base, status: { state: 'changed', version: 5 } };
        case 'older':
        case 'upgrade-failed':
          return { ...base, status: { state: 'older', version: 2, appVersion: APP_VERSION } };
        case 'unreadable':
          return { ...base, status: { state: 'unreadable', message: 'The records file is damaged. (Details: simulated)' } };
        case 'restored':
          return {
            ...base,
            status: { state: 'current', version: APP_VERSION },
            restore: { outcome: 'applied', backup: sampleBackup, keptAs, folder },
          };
        case 'restored-older':
          return {
            ...base,
            status: { state: 'older', version: 2, appVersion: APP_VERSION },
            restore: { outcome: 'applied', backup: sampleBackup, keptAs, folder },
          };
        case 'restore-failed':
          return {
            ...base,
            status: { state: 'current', version: APP_VERSION },
            restorePending: true,
            restore: {
              outcome: 'failed',
              backup: sampleBackup,
              folder,
              message:
                'The restore could not be finished, because the current records could not be moved aside (simulated: in use by another program). Nothing was changed: your records are as they were. Close any other program that might be using PIToolkit\'s files, then try again.',
            },
          };
        case 'locked-damaged-restore-failed':
          return {
            ...base,
            status: { state: 'unreadable', message: 'The records are protected by a password, and the right password was typed, but the records file is damaged, so it was not opened.' },
            restorePending: !previewRestoreCancelled,
            restore: {
              outcome: 'failed',
              backup: sampleBackup,
              folder,
              message:
                'The restore could not be started, because PIToolkit could not finish saving the records you have now into one file (simulated: database disk image is malformed). While trying, it may have written their last changes into that file. The records file has not been moved, and the backup has not been put in place. Ask for help, and give them this message.',
            },
          };
        case 'locked-missing-restore-failed':
        case 'locked-missing-restore-waiting':
          return {
            ...base,
            status: {
              state: 'unreadable',
              message:
                'The records are protected by a password, but the records file is not where PIToolkit keeps it (or is empty), so nothing was opened.',
            },
            restorePending: !previewRestoreCancelled,
            restore: {
              outcome: 'failed',
              backup: sampleBackup,
              folder,
              message:
                'The restore could not be finished, because files that do not belong to the restored records are in the way: "pitoolkit.db-wal". Nothing was changed. Ask for help, and give them this message.',
            },
          };
        default:
          return { ...base, status: { state: 'fresh' } };
      }
    },
    async finishRestore(): Promise<StartupReport> {
      const keptAs = 'pitoolkit-before-restore-20261127-140507.db';
      return {
        restore: { outcome: 'applied', backup: sampleBackup, keptAs, folder },
        restorePending: false,
        unfinished: null,
        folder,
        status: { state: 'current', version: APP_VERSION },
      };
    },
    async putBackPrevious(): Promise<StartupReport> {
      return { restore: null, restorePending: false, unfinished: null, folder, status: { state: 'current', version: APP_VERSION } };
    },
    pendingRestore: async (): Promise<string | null> =>
      previewSimulation() === 'restore-waiting' && !previewRestoreCancelled ? sampleBackup : null,
    async cancelRestore(): Promise<void> {
      previewRestoreCancelled = true;
    },
    pickBackupFile: async () => sampleBackup,
    async stageRestore(path: string): Promise<DatabaseInfo> {
      // `?simulate=restore-waiting` stages and then cannot restart, as a failed restart would.
      if (previewSimulation() !== 'restore-waiting') throw notInPreview();
      return this.checkBackup(path);
    },
    async checkBackup(path: string): Promise<DatabaseInfo> {
      const asked = previewSimulation();
      if (asked !== 'restore-check' && asked !== 'restore-waiting') throw notInPreview();
      return {
        fileName: path.split(/[\\/]/).pop() ?? path,
        path,
        modifiedMs: Date.now() - 7 * 24 * 60 * 60 * 1000,
        size: 245_760,
        schemaVersion: 2,
        appSchemaVersion: APP_VERSION,
        cases: 14,
        contacts: 0,
        invoices: 0,
      };
    },
    notInPreview: async (): Promise<never> => {
      throw notInPreview();
    },
    async copyDatabase(target: string) {
      if (!folders.has(target)) {
        throw new Error(
          `The folder "${target}" cannot be reached. If it is on a network drive, check that the drive is connected, then try again.`,
        );
      }
      const fileName = 'pitoolkit-backup-preview.db';
      return { path: joinPath(target, fileName), fileName };
    },
    async keptDatabases(): Promise<{ folder: string; files: KeptDatabase[] }> {
      const files: KeptDatabase[] =
        previewSimulation() === 'restore-check' || previewSimulation() === 'restored' || previewSimulation() === 'restore-waiting'
          ? [
              {
                fileName: 'pitoolkit-before-restore-20261127-140507.db',
                path: `${folder}\\pitoolkit-before-restore-20261127-140507.db`,
                modifiedMs: Date.now() - 2 * 60 * 60 * 1000,
                size: 262_144,
              },
            ]
          : [];
      return { folder, files: [...previewSetAside, ...files] };
    },
  };
}

/**
 * Preview only: makes a simulated folder exist, holding the given files.
 * A folder that is never registered behaves like an unreachable network
 * drive. An entry with `isDir` is a subfolder: register its own path too,
 * or it cannot be opened. Does nothing inside the installed app.
 */
export function registerPreviewFolder(
  path: string,
  files: { name: string; size: number; modifiedMs?: number; isDir?: boolean }[] = [],
): void {
  if (insideApp) return;
  preview.folders.set(
    path,
    files.map((file) => ({
      name: file.name,
      size: file.size,
      modifiedMs: file.modifiedMs ?? Date.now(),
      isDir: file.isDir === true,
    })),
  );
}
