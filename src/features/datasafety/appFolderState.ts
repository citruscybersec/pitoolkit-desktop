// Folders the PI already keeps inside the app's own folders, from before
// they were refused (0.3.0-test.5 and earlier let a picker open, and be
// accepted, in the program folder). Settings reports them; nothing is moved.

import { appFolderKind, getAppFolders, type AppFolders } from '../../lib/folders';
import { BACKUP_FOLDER, DEFAULT_PARENT_FOLDER, getSetting } from '../../lib/settings';
import { listCases } from '../../shared/cases';

export interface InAppFolders {
  /** How many cases, open or closed, have their folder there. */
  cases: number;
  /** The "new case folders go in" setting is there. */
  newCaseLocation: boolean;
  /** The backup folder is there. */
  backupFolder: boolean;
  /** Every one of them is in the program folder (rather than the data folders). */
  allInProgram: boolean;
}

/** What is kept in the app's own folders, or `null` when nothing is. */
export function findInAppFolders(
  folders: AppFolders,
  stored: { caseFolders: readonly string[]; newCaseLocation: string | null; backupFolder: string | null },
): InAppFolders | null {
  const kinds = [
    ...stored.caseFolders.map((folder) => ({ what: 'case', kind: appFolderKind(folder, folders) })),
    { what: 'new', kind: appFolderKind(stored.newCaseLocation ?? '', folders) },
    { what: 'backup', kind: appFolderKind(stored.backupFolder ?? '', folders) },
  ].filter((entry) => entry.kind !== null);
  if (kinds.length === 0) return null;
  return {
    cases: kinds.filter((entry) => entry.what === 'case').length,
    newCaseLocation: kinds.some((entry) => entry.what === 'new'),
    backupFolder: kinds.some((entry) => entry.what === 'backup'),
    allInProgram: kinds.every((entry) => entry.kind === 'program'),
  };
}

/** Reads the cases and settings and says what is kept in the app's own folders, or `null`. */
export async function checkInAppFolders(): Promise<{ found: InAppFolders; program: string | null } | null> {
  const folders = await getAppFolders();
  if (folders.program === null && folders.data.length === 0) return null;
  const cases = await listCases({ status: 'all' });
  const found = findInAppFolders(folders, {
    caseFolders: cases.map((record) => record.folderPath),
    newCaseLocation: await getSetting(DEFAULT_PARENT_FOLDER),
    backupFolder: await getSetting(BACKUP_FOLDER),
  });
  return found ? { found, program: folders.program } : null;
}

/** "3 case folders, the folder new case folders are made in and the backup folder". */
export function describeInAppFolders(found: InAppFolders): string {
  const parts: string[] = [];
  if (found.cases > 0) parts.push(found.cases === 1 ? '1 case folder' : `${found.cases} case folders`);
  if (found.newCaseLocation) parts.push('the folder new case folders are made in');
  if (found.backupFolder) parts.push('the backup folder');
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// The warning re-checks after a change of location made on the same screen.
const listeners = new Set<() => void>();

/** Called after "Change the location of several cases" changes cases. */
export function notifyLocationsChanged(): void {
  for (const listener of listeners) listener();
}

export function subscribeToLocationChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
