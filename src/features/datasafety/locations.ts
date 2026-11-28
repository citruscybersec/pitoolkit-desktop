// Changing where case folders are, for many cases at once: after moving to a
// new computer, or when the network drive gets a new letter or name.
//
// Paths are matched as Windows matches them: case does not matter, `\` and
// `/` are the same, and `%` and `_` are ordinary characters (no LIKE is
// used anywhere). A location matches whole folder names only: `Z:\Cases`
// matches `Z:\Cases` and `Z:\Cases\Smith`, never `Z:\CasesOld`.
//
// The match and the new path are worked out in SQL, and the same SQL text is
// used for the preview and for the change, so what the PI sees is what is
// done. There are no transactions, so the change is a single UPDATE.
//
// SQLite's lower() only changes A to Z. Two paths that differ only in the
// case of an accented letter are therefore not matched, which errs on the
// side of changing nothing.

import { getDb } from '../../lib/db';
import { appFolderRefusal } from '../../lib/folders';

/** A path in matching form: lower case, every `/` as `\`. */
const normal = (sql: string) => `replace(lower(${sql}), '/', '\\')`;

/** The old location ($1) in matching form, without trailing separators. */
const OLD = `rtrim(${normal('$1')}, '\\')`;

/** True for a case whose folder is the old location or inside it. */
const MATCHES = `(${normal('folder_path')} = ${OLD} OR substr(${normal('folder_path')}, 1, length(${OLD}) + 1) = ${OLD} || '\\')`;

/**
 * The case's folder at the new location ($2): the new location without its
 * trailing separators, then the rest of the old path from its first
 * separator, exactly as it was stored.
 */
const MOVED = `rtrim($2, '\\/') || substr(folder_path, length(${OLD}) + 1)`;

const withoutTrailingSeparators = (location: string) => location.trim().replace(/[\\/]+$/, '');

/** What is wrong with the two locations, in plain words, or `null`. */
export function locationProblem(oldLocation: string, newLocation: string): string | null {
  const from = withoutTrailingSeparators(oldLocation);
  const to = withoutTrailingSeparators(newLocation);
  if (from === '') return 'Enter the old location: the folder the case folders used to be in, such as Z:\\Cases.';
  if (to === '') return 'Enter the new location: the folder the case folders are in now.';
  const same = (path: string) => path.toLowerCase().replace(/\//g, '\\');
  if (same(from) === same(to)) return 'The old and new locations are the same. Enter where the case folders are now.';
  if (from.length > 1000 || to.length > 1000) return 'A location can be at most 1,000 characters.';
  return null;
}

export interface LocationChange {
  caseId: number;
  title: string;
  before: string;
  after: string;
}

/** Every case whose folder is in the old location, with its folder before and after. Changes nothing. */
export async function previewLocationChange(oldLocation: string, newLocation: string): Promise<LocationChange[]> {
  const problem = locationProblem(oldLocation, newLocation);
  if (problem) throw new Error(problem);
  const db = await getDb();
  return db.select<LocationChange>(
    `SELECT id AS caseId, title, folder_path AS before, ${MOVED} AS after
     FROM cases WHERE ${MATCHES} ORDER BY title COLLATE NOCASE, id`,
    [oldLocation.trim(), newLocation.trim()],
  );
}

/**
 * Changes the folder of every case in the old location, in one statement.
 * Returns how many changed. Refuses a new location in the app's own folders.
 */
export async function applyLocationChange(oldLocation: string, newLocation: string): Promise<number> {
  const problem = locationProblem(oldLocation, newLocation);
  if (problem) throw new Error(problem);
  const refused = await appFolderRefusal(newLocation);
  if (refused) throw new Error(`Nothing was changed. ${refused}`);
  const db = await getDb();
  const result = await db.execute(`UPDATE cases SET folder_path = ${MOVED} WHERE ${MATCHES}`, [
    oldLocation.trim(),
    newLocation.trim(),
  ]);
  return result.rowsAffected;
}

/** The folder a path is in: `Z:\Cases\Smith` → `Z:\Cases`. `null` when there is none. */
export function parentFolder(path: string): string | null {
  const trimmed = path.trim().replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (cut <= 0) return null;
  const parent = trimmed.slice(0, cut);
  // `\\server\share` is the shortest network location; `Z:` needs its separator back.
  if (/^[\\/]{2}[^\\/]+$/.test(parent)) return null;
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}
