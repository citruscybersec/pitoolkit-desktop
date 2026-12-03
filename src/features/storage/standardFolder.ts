// The standard folder for case files: a folder named "PIToolkit Cases" in the
// PI's Documents folder. While no folder is chosen it is offered, in the same
// words, in the sidebar's Case files dialog, in Settings › Storage › Case
// files and in the set-up guide's "Where things go" step, and made only when
// the PI chooses it. Each then saves it as any other choice is saved.

import { errorMessage } from '../../lib/errors';
import { createCaseFolder, folderExists } from '../../lib/files';
import { getAppFolders } from '../../lib/folders';

export const STANDARD_FOLDER_NAME = 'PIToolkit Cases';

/** The words for the offer, the same wherever it is made. */
export const STANDARD_FOLDER_WORDS = {
  use: 'Use the standard folder',
  /** The picker's button beside the offer. */
  other: 'Choose another folder…',
  line: `The standard folder is “${STANDARD_FOLDER_NAME}” in your Documents folder. It is made when you choose it.`,
  noDocuments: 'Your Documents folder could not be found, so there is no standard folder to offer. Choose a folder instead.',
} as const;

/** The PI's Documents folder, as the shell reports it, or `null` when it is not known. Never throws. */
export async function documentsFolder(): Promise<string | null> {
  const documents = (await getAppFolders()).documents;
  return documents !== null && documents.trim() !== '' ? documents.trim() : null;
}

/** Where the standard folder is, inside `documents`. */
export function standardFolderIn(documents: string): string {
  const parent = documents.replace(/[\\/]+$/, '');
  return `${parent}${parent.includes('/') && !parent.includes('\\') ? '/' : '\\'}${STANDARD_FOLDER_NAME}`;
}

/**
 * Makes the standard folder in `documents` if it is not there yet, and returns
 * it. A folder already there is used as it is. Throws a plain message when it
 * cannot be made.
 */
export async function makeStandardFolder(documents: string): Promise<{ folder: string; created: boolean }> {
  const folder = standardFolderIn(documents);
  if (await folderExists(folder)) return { folder, created: false };
  try {
    return { folder: await createCaseFolder(documents, STANDARD_FOLDER_NAME), created: true };
  } catch (error) {
    // Made in the meantime (by another window, say): use it.
    if (await folderExists(folder)) return { folder, created: false };
    const message = errorMessage(error);
    const reason = /already exists/i.test(message)
      ? `Something named "${STANDARD_FOLDER_NAME}" is already there and is not a folder.`
      : message;
    throw new Error(`The folder "${STANDARD_FOLDER_NAME}" could not be made in your Documents folder. ${reason}`);
  }
}

/**
 * Finds the Documents folder afresh and makes the standard folder in it, for
 * the caller to save. `null` when the Documents folder is not known. Throws a
 * plain message when the folder cannot be made.
 */
export async function prepareStandardFolder(): Promise<{ folder: string; created: boolean } | null> {
  const documents = await documentsFolder();
  return documents === null ? null : makeStandardFolder(documents);
}
