// Handling for files dragged into a case, most importantly emails and
// attachments dragged out of classic Outlook.
//
// Outlook does not hand over real files. It offers "virtual files" that the
// browser engine has to pull out of Outlook during the drop. Test build 0.1.0
// showed this works with classic Outlook; every drop still produces a report
// of exactly what arrived, so a problem on another computer can be traced.

import { errorMessage } from './errors';
import { saveDroppedFile, type SavedFile } from './files';

export interface DropSnapshot {
  types: string[];
  items: { kind: string; type: string }[];
  files: File[];
}

export interface DroppedFileResult {
  name: string;
  type: string;
  size: number;
  savedAs?: string;
  error?: string;
}

export interface DropReport {
  at: string;
  engine: string;
  types: string[];
  items: { kind: string; type: string }[];
  files: DroppedFileResult[];
}

/**
 * True when a drop came from the new Outlook for Windows (or Outlook on the
 * web). It does not offer files, real or virtual: only a short note naming the
 * rows that were dragged, under a type such as `multimaillistconversationrows`,
 * `multimaillistmessagerows` or `maillistrow`. Nothing in that note is the
 * email itself, so there is nothing to save, and the screens say so plainly
 * instead of treating it as a fault.
 */
export function fromNewOutlook(offer: { types: readonly string[]; files: readonly unknown[] }): boolean {
  return offer.files.length === 0 && offer.types.some((type) => /^(multi)?maillist/i.test(type));
}

/** What to tell the PI when a drop from the new Outlook brought nothing. One line; the screens add where to save. */
export const NEW_OUTLOOK_LINE = 'The new Outlook does not hand emails or attachments to other apps.';

/**
 * Copies what the drop offers out of the event. The browser empties the
 * event's data as soon as the handler returns, so this must be called
 * straight away, before anything is awaited.
 */
export function snapshotDrop(data: DataTransfer): DropSnapshot {
  return {
    types: Array.from(data.types),
    items: Array.from(data.items).map((item) => ({ kind: item.kind, type: item.type })),
    files: Array.from(data.files),
  };
}

/**
 * Saves each dropped file into the case folder and records what happened.
 * `onSaved` is called after each file is saved, with the bytes that were
 * written; it is where a screen calls `runCaseFileSavedHooks`. A failure in
 * `onSaved` is not reported as a failed save.
 */
export async function saveDrop(
  folder: string,
  snapshot: DropSnapshot,
  onSaved?: (file: SavedFile, bytes: Uint8Array) => void,
): Promise<DropReport> {
  const files: DroppedFileResult[] = [];

  // One at a time, so files land in the order they were dropped.
  for (const file of snapshot.files) {
    const result: DroppedFileResult = { name: file.name, type: file.type, size: file.size };
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) {
        // An empty email file would look real in the folder but hold nothing.
        result.error = 'Arrived empty (0 bytes), so it was not saved.';
      } else {
        const saved = await saveDroppedFile(folder, file.name, bytes);
        result.savedAs = saved.name;
        result.size = saved.size;
        try {
          onSaved?.(saved, bytes);
        } catch (error) {
          console.error('After saving a dropped file:', error);
        }
      }
    } catch (error) {
      result.error = errorMessage(error);
    }
    files.push(result);
  }

  return {
    at: new Date().toISOString(),
    engine: navigator.userAgent,
    types: snapshot.types,
    items: snapshot.items,
    files,
  };
}

export function savedCount(report: DropReport): number {
  return report.files.filter((file) => file.savedAs !== undefined).length;
}

/** A plain-text version of the report, for pasting into an email or issue. */
export function reportText(report: DropReport, appKind: string): string {
  const lines = [
    'PIToolkit drop test report',
    `Time: ${report.at}`,
    `App: ${appKind}`,
    `Engine: ${report.engine}`,
    `Formats offered: ${report.types.length > 0 ? report.types.join(', ') : '(none)'}`,
    `Items offered: ${
      report.items.length > 0
        ? report.items.map((item) => `${item.kind}:${item.type || '(no type)'}`).join(', ')
        : '(none)'
    }`,
    `Files received: ${report.files.length}`,
  ];
  report.files.forEach((file, index) => {
    const outcome = file.savedAs !== undefined ? `saved as "${file.savedAs}"` : `NOT saved: ${file.error}`;
    lines.push(
      `  ${index + 1}. "${file.name}" (${file.type || 'no type'}, ${file.size} bytes) ${outcome}`,
    );
  });
  return lines.join('\n');
}
