// Browsing a case folder the way File Explorer shows it: which folder is on
// screen, what kind of file each entry is, and how the list is sorted. No
// screen code here, so all of it is tested.

import { caseFilePath, type FileEntry } from '../../lib/files';

/** The columns the list can be sorted by. */
export type SortKey = 'name' | 'modified' | 'type' | 'size';

export interface Sort {
  key: SortKey;
  descending: boolean;
}

/** As File Explorer starts: by name, A to Z. */
export const DEFAULT_SORT: Sort = { key: 'name', descending: false };

/**
 * The sort after the PI selects a column heading. The same column again
 * reverses it. A new column starts the way that is most useful: names and
 * types A to Z, dates newest first, sizes largest first.
 */
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, descending: !current.descending };
  return { key, descending: key === 'modified' || key === 'size' };
}

const TYPE_LABELS: Record<string, string> = {
  pdf: 'PDF document',
  doc: 'Word document',
  docx: 'Word document',
  dot: 'Word template',
  dotx: 'Word template',
  rtf: 'Rich text document',
  odt: 'OpenDocument text',
  txt: 'Text document',
  xls: 'Excel spreadsheet',
  xlsx: 'Excel spreadsheet',
  csv: 'CSV file',
  ppt: 'PowerPoint presentation',
  pptx: 'PowerPoint presentation',
  msg: 'Outlook email',
  eml: 'Email',
  jpg: 'JPEG image',
  jpeg: 'JPEG image',
  png: 'PNG image',
  gif: 'GIF image',
  bmp: 'Bitmap image',
  tif: 'TIFF image',
  tiff: 'TIFF image',
  heic: 'HEIC image',
  webp: 'WebP image',
  mp4: 'MP4 video',
  m4v: 'MP4 video',
  mov: 'MOV video',
  avi: 'AVI video',
  wmv: 'WMV video',
  mkv: 'MKV video',
  mts: 'AVCHD video',
  mp3: 'MP3 audio',
  wav: 'WAV audio',
  m4a: 'M4A audio',
  wma: 'WMA audio',
  zip: 'Zip archive',
  htm: 'Web page',
  html: 'Web page',
};

/** What kind of thing an entry is, in the words File Explorer uses: "File folder", "PDF document", "XYZ file". */
export function fileTypeLabel(entry: Pick<FileEntry, 'name' | 'isDir'>): string {
  if (entry.isDir) return 'File folder';
  const dot = entry.name.lastIndexOf('.');
  const extension = dot > 0 ? entry.name.slice(dot + 1) : '';
  if (extension === '' || !/^[A-Za-z0-9]{1,10}$/.test(extension)) return 'File';
  return TYPE_LABELS[extension.toLowerCase()] ?? `${extension.toUpperCase()} file`;
}

// Names sort as File Explorer sorts them: without regard to case, and with
// numbers in order ("IMG_9" before "IMG_10").
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The entries in the order to show them. Folders always come first, A to Z,
 * whatever the sort: a folder has no size or type worth sorting by, and it
 * should not move when the PI sorts the files. Entries that are equal in the
 * sorted column fall back to their names.
 */
export function sortEntries(entries: readonly FileEntry[], sort: Sort): FileEntry[] {
  const folders = entries.filter((entry) => entry.isDir).sort((a, b) => byName.compare(a.name, b.name));
  const direction = sort.descending ? -1 : 1;
  const files = entries
    .filter((entry) => !entry.isDir)
    .sort((a, b) => {
      let order = 0;
      if (sort.key === 'modified') order = a.modifiedMs - b.modifiedMs;
      else if (sort.key === 'size') order = a.size - b.size;
      else if (sort.key === 'type') order = byName.compare(fileTypeLabel(a), fileTypeLabel(b));
      else order = byName.compare(a.name, b.name);
      return order !== 0 ? order * direction : byName.compare(a.name, b.name);
    });
  return [...folders, ...files];
}

/** The full path of the subfolder reached by going into `segments`, one after another, from the case folder. */
export function folderAt(caseFolder: string, segments: readonly string[]): string {
  return segments.reduce((path, segment) => caseFilePath(path, segment), caseFolder);
}

/**
 * A file's name as the rest of the app records it: from the case folder,
 * with the subfolders in front (`Court documents\Complaint.pdf`), using the
 * case folder's own separator. `caseFilePath(caseFolder, …)` of it is the
 * file's full path.
 */
export function nameFromCaseFolder(caseFolder: string, segments: readonly string[], name: string): string {
  const separator = caseFolder.includes('\\') || !caseFolder.includes('/') ? '\\' : '/';
  return [...segments, name].join(separator);
}

/** The path bar: the case folder first, then each subfolder on the way down. `depth` is how many segments to keep. */
export function crumbs(segments: readonly string[]): { label: string; depth: number }[] {
  return [{ label: 'Case folder', depth: 0 }, ...segments.map((label, index) => ({ label, depth: index + 1 }))];
}

// Where the PI was in each case's folder, for this session: coming back to
// the Files tab returns to the same subfolder. The place belongs to the folder
// the case had then: once the case is pointed at another folder ("Change
// folder", from any tab), the old subfolders mean nothing and are forgotten.
const lastPlace = new Map<number, { folder: string; segments: string[] }>();

export function rememberedPlace(caseId: number, caseFolder: string): string[] {
  const place = lastPlace.get(caseId);
  return place && place.folder === caseFolder ? [...place.segments] : [];
}

export function rememberPlace(caseId: number, caseFolder: string, segments: readonly string[]): void {
  if (segments.length === 0) lastPlace.delete(caseId);
  else lastPlace.set(caseId, { folder: caseFolder, segments: [...segments] });
}
