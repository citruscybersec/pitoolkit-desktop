// Running an export: make a new folder, then read and write one kind of
// record at a time. Nothing in an existing folder is touched.

import { errorMessage } from '../../lib/errors';
import { caseFilePath, createCaseFolder, folderExists, safeFileName, saveDroppedFile } from '../../lib/files';
import { log } from '../../lib/log';
import { csvBytes } from './csv';
import { ALL_KINDS, BILLING_KINDS, type ExportKind } from './kinds';
import { fetchCaseTitle, type Scope } from './repo';

export type ExportPlan =
  | { type: 'everything' }
  | { type: 'case'; caseId: number }
  | { type: 'billing'; from: string; to: string };

/** What happened to one file. */
export interface FileResult {
  fileName: string;
  description: string;
  /** `written`: it is in the folder. `failed`: it could not be read or saved. `skipped`: not tried, because an earlier file could not be saved. */
  state: 'written' | 'failed' | 'skipped';
  /** Data rows, not counting the headings. Known for a written file. */
  rows: number | null;
  /** The name the file was saved under, which may differ from `fileName`. */
  savedAs: string | null;
  error: string | null;
}

export interface ExportResult {
  folderPath: string;
  files: FileResult[];
  /** The README, or null if it could not be written. */
  readme: { state: 'written' | 'failed' | 'skipped'; error: string | null };
  /** True when every data file and the README were written. */
  complete: boolean;
}

export interface Progress {
  /** Files finished so far, of `total`. */
  done: number;
  total: number;
  /** The file being worked on. */
  fileName: string;
}

export interface RunOptions {
  /** The folder the PI chose; the export makes a new folder inside it. */
  parentFolder: string;
  plan: ExportPlan;
  /** The app's version, for the README. */
  appVersion: string;
  now?: Date;
  onProgress?: (progress: Progress) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `PIToolkit export 2026-11-27 1405`. */
export function exportFolderName(now: Date, caseTitle?: string): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `PIToolkit export ${stamp}${caseTitle === undefined ? '' : ` - ${caseTitle}`}`;
}

/** The kinds and read scope for a plan. */
export function planParts(plan: ExportPlan): { kinds: readonly ExportKind[]; scope: Scope } {
  switch (plan.type) {
    case 'everything':
      return { kinds: ALL_KINDS, scope: {} };
    case 'case':
      return { kinds: ALL_KINDS, scope: { caseId: plan.caseId } };
    case 'billing':
      return { kinds: BILLING_KINDS, scope: { from: plan.from, to: plan.to } };
  }
}

const MAX_SAME_MINUTE = 50;

/**
 * Makes the export's folder. If one with that name is already there (two
 * exports in the same minute), uses `… (2)`, `… (3)` and so on. Each name
 * is checked first, so a taken name is passed over without a failed call
 * (which the log would record as a failure); the folder is still created
 * with a call that refuses an existing folder, so nothing is ever written
 * into one. Any other failure is thrown as it is.
 */
export async function createExportFolder(parent: string, name: string): Promise<string> {
  for (let n = 1; n <= MAX_SAME_MINUTE; n += 1) {
    const candidate = n === 1 ? name : `${name} (${n})`;
    if (await folderExists(caseFilePath(parent, safeFileName(candidate)))) continue;
    try {
      return await createCaseFolder(parent, candidate);
    } catch (error) {
      // Taken in the moment since the check, or by a file of that name: try the next.
      if (!/already exists/i.test(errorMessage(error))) throw error;
    }
  }
  throw new Error(`There are already ${MAX_SAME_MINUTE} exports with this name in that folder. Choose another folder.`);
}

const yield_ = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Describes a plan in words, for the README. */
function planDescription(plan: ExportPlan, caseTitle: string | null): string {
  if (plan.type === 'everything') return 'Everything: every kind of record, for all cases.';
  if (plan.type === 'case') return `One case: ${caseTitle ?? `case ${plan.caseId}`}.`;
  return `Billing from ${plan.from} to ${plan.to}, both days included. Time entries and expenses are chosen by their date, invoices by their issue date.`;
}

function readmeText(
  options: RunOptions,
  caseTitle: string | null,
  files: readonly FileResult[],
  now: Date,
): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const lines = [
    'PIToolkit export',
    '================',
    '',
    `Made on: ${stamp} (this computer's local time)`,
    `Made by: PIToolkit desktop, version ${options.appVersion}`,
    `What it holds: ${planDescription(options.plan, caseTitle)}`,
    '',
    'The files',
    '---------',
  ];
  for (const file of files) {
    const name = file.savedAs ?? file.fileName;
    if (file.state === 'written') lines.push(`${name}: ${file.rows} row${file.rows === 1 ? '' : 's'}. ${file.description}`);
    else lines.push(`${file.fileName}: NOT WRITTEN. ${file.description}`);
  }
  lines.push(
    '',
    'About the files',
    '---------------',
    '- Each file is a CSV (comma separated) file in UTF-8 that opens in Excel, LibreOffice and most other programs.',
    '- The first row of each file is the column headings. A file with no records has only that row.',
    '- Every record has an ID, and a row refers to other records by their IDs, so files can be matched to each other.',
    '- Amounts are plain numbers in dollars with two decimals, for example 12.50. A discount is a negative number.',
    '- Time is given in minutes and in decimal hours (90 minutes is 1.50 hours).',
    '- Dates are written YYYY-MM-DD and times YYYY-MM-DD HH:MM, as you entered them. "Created (UTC)" is when the record was made, in universal time.',
    '- Text that begins with = + - or @ starts with an apostrophe (\'). This keeps a spreadsheet from treating it as a formula. The apostrophe is not part of the original text.',
    '- Excel drops the leading zeros of a value that is only digits (a court case number of 007 shows as 7). The file itself keeps them. To keep them in Excel, import the file with Data > From Text/CSV and set that column to Text.',
    '- Case files (emails, documents, photographs and so on) stay in their case folders. They are not copied into this export; the files here only list their names.',
    '- Voided invoices and closed cases are included and marked as such.',
    '',
  );
  return lines.join('\r\n');
}

/**
 * Runs an export. A failure to make the folder is thrown. After that, each
 * file succeeds or fails on its own and the result says which:
 * - if a kind cannot be read from the database, that file is `failed` and the
 *   others carry on;
 * - if a file cannot be saved (the folder has become unreachable), it is
 *   `failed`, the rest are `skipped`, and the README is not attempted.
 * Files already written stay.
 */
export async function runExport(options: RunOptions): Promise<ExportResult> {
  const now = options.now ?? new Date();
  const { kinds, scope } = planParts(options.plan);

  let caseTitle: string | null = null;
  if (options.plan.type === 'case') {
    caseTitle = await fetchCaseTitle(options.plan.caseId);
    if (caseTitle === null) throw new Error('This case no longer exists. It may have been deleted.');
  }

  const folderPath = await createExportFolder(
    options.parentFolder,
    exportFolderName(now, caseTitle === null ? undefined : caseTitle),
  );

  const files: FileResult[] = kinds.map((kind) => ({
    fileName: kind.fileName,
    description: kind.description,
    state: 'skipped',
    rows: null,
    savedAs: null,
    error: null,
  }));

  let folderLost = false;
  for (let index = 0; index < kinds.length; index += 1) {
    if (folderLost) break;
    const kind = kinds[index];
    options.onProgress?.({ done: index, total: kinds.length, fileName: kind.fileName });
    await yield_();
    const result = files[index];
    let bytes: Uint8Array;
    let rowCount: number;
    try {
      const rows = await kind.read(scope);
      rowCount = rows.length;
      bytes = csvBytes(kind.headings, rows);
    } catch (error) {
      result.state = 'failed';
      result.error = `These records could not be read. ${errorMessage(error)}`;
      continue;
    }
    try {
      const saved = await saveDroppedFile(folderPath, kind.fileName, bytes);
      result.state = 'written';
      result.rows = rowCount;
      result.savedAs = saved.name;
    } catch (error) {
      result.state = 'failed';
      result.error = `The file could not be saved. ${errorMessage(error)}`;
      folderLost = true;
    }
  }
  options.onProgress?.({ done: kinds.length, total: kinds.length, fileName: 'README.txt' });

  let readme: ExportResult['readme'] = { state: 'skipped', error: null };
  if (!folderLost) {
    try {
      const text = readmeText(options, caseTitle, files, now);
      await saveDroppedFile(folderPath, 'README.txt', new TextEncoder().encode(`﻿${text}`));
      readme = { state: 'written', error: null };
    } catch (error) {
      readme = { state: 'failed', error: `README.txt could not be saved. ${errorMessage(error)}` };
    }
  }

  const complete = readme.state === 'written' && files.every((file) => file.state === 'written');
  const written = files.filter((file) => file.state === 'written');
  log.info('Export finished', {
    kind: options.plan.type,
    files: written.length,
    rows: written.reduce((sum, file) => sum + (file.rows ?? 0), 0),
    complete,
  });
  return { folderPath, files, readme, complete };
}
