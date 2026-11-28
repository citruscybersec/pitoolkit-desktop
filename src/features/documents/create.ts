// Creating a document: fill the template, save it into the case folder.

import { runCaseFileSavedHooks } from '../../app/registry';
import { errorMessage } from '../../lib/errors';
import { folderExists, saveDroppedFile, type SavedFile } from '../../lib/files';
import { log } from '../../lib/log';
import type { PreparedDocument } from './data';
import { loadTemplate, type TemplateChoice } from './templates';

export interface CreatedDocument {
  file: SavedFile;
  /** The case folder it was saved into. */
  folderPath: string;
  /** The template that was filled, and anything to say about it. */
  template: TemplateChoice;
}

/**
 * Fills the document's template and saves the result into the case folder.
 * The folder is checked first: if it cannot be reached, nothing is created.
 * The save never overwrites; a name already taken gets " (2)" and so on.
 */
export async function createDocument(prepared: PreparedDocument): Promise<CreatedDocument> {
  if (!(await folderExists(prepared.folderPath))) {
    throw new Error(
      `The case folder “${prepared.folderPath}” cannot be reached, so no document was created. If it is on a network drive, check that the drive is connected, then try again.`,
    );
  }
  const { choice, bytes } = await loadTemplate(prepared.template);

  // The document library is loaded here, the first time a document is made, not when the app starts.
  const { renderDocument } = await import('./engine');
  let document: Uint8Array;
  try {
    document = await renderDocument(bytes, prepared.data);
  } catch (error) {
    const which = choice.source === 'own' ? `Your template “${choice.path}”` : 'The built-in template';
    throw new Error(`${which} could not be filled in. ${errorMessage(error)}`);
  }

  const file = await saveDroppedFile(prepared.folderPath, prepared.fileName, document);
  log.info('Document created', { kind: prepared.template, template: choice.source, caseId: prepared.caseId });
  // Other features may read files saved into a case; their failures are logged and never stop this one.
  void runCaseFileSavedHooks({ caseId: prepared.caseId, folderPath: prepared.folderPath, file, bytes: document });
  return { file, folderPath: prepared.folderPath, template: choice };
}
