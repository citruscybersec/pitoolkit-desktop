// Which template each document uses: the PI's own, when their templates
// folder holds a file with the built-in template's name, otherwise the one
// that ships with the app (templates/ in the repository).

import { listCaseFiles, readFile, saveDroppedFile } from '../../lib/files';
import { errorMessage } from '../../lib/errors';
import { TEMPLATES_FOLDER, getSetting, setSetting } from '../../lib/settings';
import investigationReportUrl from '../../../templates/investigation-report.docx?url';
import invoiceUrl from '../../../templates/invoice.docx?url';
import proofOfServiceUrl from '../../../templates/proof-of-service.docx?url';
import surveillanceLogUrl from '../../../templates/surveillance-log.docx?url';
import { TEMPLATE_FILES, TEMPLATE_IDS, type TemplateId } from './templateFiles';

const BUILT_IN_URLS: Record<TemplateId, string> = {
  invoice: invoiceUrl,
  'proof-of-service': proofOfServiceUrl,
  'investigation-report': investigationReportUrl,
  'surveillance-log': surveillanceLogUrl,
};

export interface TemplateChoice {
  id: TemplateId;
  /** `own`: the PI's file at `path`. `built-in`: the template that ships with the app. */
  source: 'own' | 'built-in';
  /** The PI's file, when `source` is `own`. */
  path: string | null;
  /**
   * Why the built-in template is used although a templates folder is set,
   * in plain words; null when nothing needs saying.
   */
  note: string | null;
  /** True when the note is a problem (the folder or file could not be read), not just information. */
  problem: boolean;
}

/** The templates folder from Settings, or `''` when none is set. */
export async function getTemplatesFolder(): Promise<string> {
  return ((await getSetting(TEMPLATES_FOLDER)) ?? '').trim();
}

/** Sets the templates folder; `''` goes back to the built-in templates. */
export async function setTemplatesFolder(folder: string): Promise<void> {
  await setSetting(TEMPLATES_FOLDER, folder.trim());
}

/** `folder` and `name` joined with the folder's own separator. */
export function joinFolder(folder: string, name: string): string {
  const separator = folder.includes('\\') || !folder.includes('/') ? '\\' : '/';
  return `${folder.replace(/[\\/]+$/, '')}${separator}${name}`;
}

const builtIn = (id: TemplateId, note: string | null = null, problem = false): TemplateChoice => ({
  id,
  source: 'built-in',
  path: null,
  note,
  problem,
});

/**
 * Works out which template each document would use now. Reads the templates
 * folder once. Never throws: a folder that cannot be reached means the
 * built-in templates, with a note saying so.
 */
export async function chooseTemplates(ids: readonly TemplateId[] = TEMPLATE_IDS): Promise<Record<TemplateId, TemplateChoice>> {
  const out = {} as Record<TemplateId, TemplateChoice>;
  let folder: string;
  try {
    folder = await getTemplatesFolder();
  } catch (error) {
    for (const id of ids) {
      out[id] = builtIn(id, `Your templates folder could not be read from Settings, so the built-in template is used. ${errorMessage(error)}`, true);
    }
    return out;
  }
  if (folder === '') {
    for (const id of ids) out[id] = builtIn(id);
    return out;
  }
  let names: Map<string, string>;
  try {
    const entries = await listCaseFiles(folder);
    names = new Map(entries.filter((entry) => !entry.isDir).map((entry) => [entry.name.toLowerCase(), entry.name]));
  } catch {
    for (const id of ids) {
      out[id] = builtIn(
        id,
        `Your templates folder “${folder}” cannot be reached, so the built-in template is used. If it is on a network drive, check that the drive is connected.`,
        true,
      );
    }
    return out;
  }
  for (const id of ids) {
    const name = names.get(TEMPLATE_FILES[id].toLowerCase());
    out[id] = name
      ? { id, source: 'own', path: joinFolder(folder, name), note: null, problem: false }
      : builtIn(id, `Your templates folder has no file named “${TEMPLATE_FILES[id]}”, so the built-in template is used.`);
  }
  return out;
}

/** The bytes of a built-in template. */
export async function builtInTemplateBytes(id: TemplateId): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(BUILT_IN_URLS[id]);
  } catch (error) {
    throw new Error(`The built-in ${TEMPLATE_FILES[id]} template could not be loaded. ${errorMessage(error)} Close the app and open it again.`);
  }
  if (!response.ok) {
    throw new Error(`The built-in ${TEMPLATE_FILES[id]} template could not be loaded. Close the app and open it again.`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * The template to fill for `id` and where it came from. When the PI's own
 * file cannot be read (it was moved, or the drive went offline since the
 * folder was listed), the built-in template is used and the note says so.
 */
export async function loadTemplate(id: TemplateId): Promise<{ choice: TemplateChoice; bytes: Uint8Array }> {
  const choice = (await chooseTemplates([id]))[id];
  if (choice.source === 'own' && choice.path !== null) {
    try {
      return { choice, bytes: await readFile(choice.path) };
    } catch (error) {
      const fallback = builtIn(id, `Your template “${choice.path}” could not be read, so the built-in template was used. ${errorMessage(error)}`, true);
      return { choice: fallback, bytes: await builtInTemplateBytes(id) };
    }
  }
  return { choice, bytes: await builtInTemplateBytes(id) };
}

export interface CopyReport {
  /** File names copied into the folder. */
  copied: string[];
  /** File names already in the folder, which were left exactly as they were. */
  skipped: string[];
}

/**
 * Copies the built-in templates into `folder` so the PI can change them in
 * Word. A file of the same name already there is never replaced. Stops at
 * the first failure, saying which were copied.
 */
export async function copyBuiltInTemplates(folder: string): Promise<CopyReport> {
  const entries = await listCaseFiles(folder);
  const present = new Set(entries.map((entry) => entry.name.toLowerCase()));
  const report: CopyReport = { copied: [], skipped: [] };
  for (const id of TEMPLATE_IDS) {
    const name = TEMPLATE_FILES[id];
    if (present.has(name.toLowerCase())) {
      report.skipped.push(name);
      continue;
    }
    try {
      const saved = await saveDroppedFile(folder, name, await builtInTemplateBytes(id));
      if (saved.name !== name) {
        // Another file of this name appeared since the folder was listed; the copy got a different name.
        throw new Error(`A file named ${name} appeared in the folder while copying, so the copy was saved as ${saved.name}, which the app does not use. Delete ${saved.name}.`);
      }
      report.copied.push(name);
    } catch (error) {
      const done = report.copied.length > 0 ? ` ${report.copied.join(', ')} ${report.copied.length === 1 ? 'was' : 'were'} copied.` : '';
      throw new Error(`${name} could not be copied. ${errorMessage(error)}${done}`);
    }
  }
  return report;
}
