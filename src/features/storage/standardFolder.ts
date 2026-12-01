// The standard folder for case files: a folder named "PIToolkit Cases" in the
// PI's Documents folder. It is offered in the Case files dialog when no folder
// is chosen, and made only when the PI chooses it.

import { errorMessage } from '../../lib/errors';
import { createCaseFolder, folderExists } from '../../lib/files';
import { getAppFolders } from '../../lib/folders';

export const STANDARD_FOLDER_NAME = 'PIToolkit Cases';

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
