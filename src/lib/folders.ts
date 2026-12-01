// Comparing folder paths as Windows does, and keeping the PI's own files out
// of the app's own folders.
//
// The installed app lives in `%LOCALAPPDATA%\PIToolkit`, beside its uninstaller;
// its records are in `%APPDATA%\com.pitoolkit.desktop` and its log in
// `%LOCALAPPDATA%\com.pitoolkit.desktop\logs`. An uninstall or an update can
// remove what is in those folders, so case folders, backups, exports,
// templates and support files must never be kept there. `appFolderRefusal`
// is the one rule every folder choice uses.

import { invoke } from '@tauri-apps/api/core';

import { insideApp } from './env';

// Windows treats `Z:\Cases\Smith` and `z:/cases/smith/` as the same folder.
const comparableFolder = (path: string) => path.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

/** Whether two paths name the same folder, as Windows compares them. */
export function sameFolder(a: string, b: string): boolean {
  const left = comparableFolder(a);
  return left !== '' && left === comparableFolder(b);
}

/** Whether `inner` is a folder somewhere inside `outer` (not the same folder). */
export function folderIsInside(inner: string, outer: string): boolean {
  const parent = comparableFolder(outer);
  return parent !== '' && comparableFolder(inner).startsWith(`${parent}\\`);
}

/** Whether `folder` is `outer` or somewhere inside it. */
export function folderIsOrIsInside(folder: string, outer: string): boolean {
  return sameFolder(folder, outer) || folderIsInside(folder, outer);
}

/** The app's own folders, as the shell reports them. Empty in preview, unless asked for (see `previewAppFolders`). */
export interface AppFolders {
  /** The folder of the running program, or `null` if it is not known. */
  program: string | null;
  /** Where the app keeps its records and its log. */
  data: string[];
  /** The user's Documents folder, or `null` if it is not known. */
  documents: string | null;
}

export const NO_APP_FOLDERS: AppFolders = { program: null, data: [], documents: null };

/**
 * A drive or share on its own (`C:\`, `\\server\share`). Never treated as an
 * app folder, so a program run from the top of a drive does not make the
 * whole drive refused.
 */
function isTopOfDrive(path: string): boolean {
  const parts = comparableFolder(path).split('\\').filter((part) => part !== '');
  return path.trim().startsWith('\\\\') || path.trim().startsWith('//') ? parts.length <= 2 : parts.length <= 1;
}

/** Which of the app's own folders `folder` is, or is inside: `program`, `data`, or `null` for neither. */
export function appFolderKind(folder: string, folders: AppFolders): 'program' | 'data' | null {
  if (folder.trim() === '') return null;
  const hit = (outer: string | null) => outer !== null && outer.trim() !== '' && !isTopOfDrive(outer) && folderIsOrIsInside(folder, outer);
  if (hit(folders.program)) return 'program';
  if (folders.data.some(hit)) return 'data';
  return null;
}

/** What to choose instead, said in every refusal. */
const CHOOSE_INSTEAD = 'Choose a folder in your Documents folder, or on the network drive.';

/**
 * Why `folder` cannot hold the PI's own files, in plain words, or `null` if
 * it can. Refused: the app's program folder and its data folders, and any
 * folder inside them.
 */
export function appFolderRefusalFor(folder: string, folders: AppFolders): string | null {
  const kind = appFolderKind(folder, folders);
  if (kind === 'program') {
    return `This folder is part of the folder PIToolkit itself is installed in. Anything kept there can be removed when PIToolkit is updated or uninstalled. ${CHOOSE_INSTEAD}`;
  }
  if (kind === 'data') {
    return `This folder is part of the folder where PIToolkit keeps its own records and log, which can be removed when PIToolkit is uninstalled. ${CHOOSE_INSTEAD}`;
  }
  return null;
}

let loaded: Promise<AppFolders> | null = null;

/**
 * The app's own folders. In the installed app they come from the shell
 * (`shell_info`), once per session; if the shell cannot say, nothing is
 * refused. Never throws.
 */
export function getAppFolders(): Promise<AppFolders> {
  if (!insideApp) return Promise.resolve(previewAppFolders());
  if (loaded === null) {
    loaded = invoke<{ programFolder: string | null; dataFolders: string[]; documentsFolder: string | null }>('shell_info')
      .then((info) => ({ program: info.programFolder ?? null, data: info.dataFolders ?? [], documents: info.documentsFolder ?? null }))
      .catch(() => {
        loaded = null; // ask again next time
        return NO_APP_FOLDERS;
      });
  }
  return loaded;
}

/** Preview's Documents folder, a simulated folder that can be reached (see `src/lib/files.ts`). */
export const PREVIEW_DOCUMENTS_FOLDER = 'C:\\Users\\Preview\\Documents';

/**
 * Preview has no program folder, so it refuses nothing. For reviewing the
 * screens, `?programfolder=Z:\Cases` (any path) pretends the app is
 * installed there: choosing that folder is then refused, and cases already
 * in it are reported on Settings. Its Documents folder is
 * `PREVIEW_DOCUMENTS_FOLDER`, or not known with `?simulate=no-documents-folder`.
 */
export function previewAppFolders(): AppFolders {
  if (typeof window === 'undefined') return NO_APP_FOLDERS;
  const query = new URLSearchParams(window.location.search);
  const program = query.get('programfolder');
  return {
    ...NO_APP_FOLDERS,
    program: program && program.trim() !== '' ? program.trim() : null,
    documents: query.get('simulate') === 'no-documents-folder' ? null : PREVIEW_DOCUMENTS_FOLDER,
  };
}

/** Why `folder` cannot hold the PI's own files, or `null`. See `appFolderRefusalFor`. Never throws. */
export async function appFolderRefusal(folder: string): Promise<string | null> {
  return appFolderRefusalFor(folder, await getAppFolders());
}

/**
 * Where a folder or file picker opens: the remembered location, unless there
 * is none or it is one of the app's own folders; then the Documents folder.
 * Without this, Windows opens the picker in the program folder (the
 * program's working folder).
 */
export function pickerStartFor(startIn: string | undefined, folders: AppFolders): string | undefined {
  const remembered = startIn?.trim() ?? '';
  if (remembered !== '' && appFolderKind(remembered, folders) === null) return remembered;
  return folders.documents ?? undefined;
}
