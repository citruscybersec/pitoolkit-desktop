// The check of case folders in Settings › Storage: which cases' folders
// cannot be reached. It runs only when the PI asks (opening that part from a
// link, or "Check folders"), never on every visit to Settings, and its cost
// does not grow with each case: one statement reads the cases' folders, one
// call across the app's bridge checks them all (`unreachableFolders`, which
// looks at each drive or share once first), and the answer holds only the
// few that cannot be reached. Open cases (on hold too) are checked first;
// closed ones only when asked.

import { getDb } from '../../lib/db';
import { unreachableFolders } from '../../lib/files';

/** Which cases a check covers. */
export type FolderCheckScope = 'open' | 'closed';

export interface CaseFolder {
  id: number;
  title: string;
  folderPath: string;
}

/** A folder the app remembers besides the cases', checked along with them. */
export interface OtherFolder {
  label: string;
  path: string;
}

export interface FolderCheck {
  scope: FolderCheckScope;
  /** How many cases' folders were checked. */
  checked: number;
  /** The cases whose folder cannot be reached, newest first. */
  unreachable: CaseFolder[];
  /** The other folders given that cannot be reached. */
  otherUnreachable: OtherFolder[];
}

/** The open (or closed) cases and their folders, newest first: one statement. */
export async function caseFoldersFor(scope: FolderCheckScope): Promise<CaseFolder[]> {
  const db = await getDb();
  return db.select<CaseFolder>(
    `SELECT id, title, folder_path AS folderPath FROM cases WHERE ${scope === 'closed' ? "status = 'closed'" : "status <> 'closed'"} ORDER BY id DESC`,
  );
}

/** Checks the folders of the open (or closed) cases, and `others`, in one call. */
export async function checkCaseFolders(scope: FolderCheckScope, others: readonly OtherFolder[] = []): Promise<FolderCheck> {
  const cases = await caseFoldersFor(scope);
  const unreachable = new Set(await unreachableFolders([...cases.map((c) => c.folderPath), ...others.map((o) => o.path)]));
  return {
    scope,
    checked: cases.length,
    unreachable: cases.filter((_, at) => unreachable.has(at)),
    otherUnreachable: others.filter((_, at) => unreachable.has(cases.length + at)),
  };
}

const count = (n: number) => n.toLocaleString('en-US');

/** What a check found, in one or two sentences: "Checked 214 open cases' folders. 2 cannot be reached." */
export function folderCheckSentence(check: Pick<FolderCheck, 'scope' | 'checked' | 'unreachable'>): string {
  const { scope, checked } = check;
  const bad = check.unreachable.length;
  if (checked === 0) return scope === 'open' ? 'There are no open cases.' : 'There are no closed cases.';
  const what = checked === 1 ? `Checked 1 ${scope} case’s folder.` : `Checked ${count(checked)} ${scope} cases’ folders.`;
  if (bad === 0) return `${what} ${checked === 1 ? 'It can be reached.' : 'All can be reached.'}`;
  if (bad === checked) return `${what} ${checked === 1 ? 'It cannot be reached.' : 'None can be reached.'}`;
  return `${what} ${count(bad)} cannot be reached.`;
}
