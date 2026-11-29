// Evidence records and the files linked to them. A link is only a file name
// inside the case folder: nothing here ever touches the file itself.

import { getDb } from '../../lib/db';
import { errorMessage } from '../../lib/errors';
import type { FileEntry } from '../../lib/files';

export type EvidenceKind = 'social_media' | 'photo' | 'video' | 'document' | 'site_survey' | 'other';

export const EVIDENCE_KINDS: EvidenceKind[] = ['social_media', 'photo', 'video', 'document', 'site_survey', 'other'];

export const EVIDENCE_KIND_LABELS: Record<EvidenceKind, string> = {
  social_media: 'Social media search',
  photo: 'Photo',
  video: 'Video',
  document: 'Document',
  site_survey: 'Site survey',
  other: 'Other',
};

export interface EvidenceInput {
  kind: EvidenceKind;
  title: string;
  description: string;
  /** Local wall-clock time `YYYY-MM-DDTHH:MM` (or just a date), as typed; `null` when not entered. */
  collectedAt: string | null;
  location: string;
  source: string;
  surveillanceSessionId: number | null;
  siteLighting: string;
  siteTraffic: string;
  siteMeasurements: string;
}

export interface EvidenceItem extends EvidenceInput {
  id: number;
  caseId: number;
  createdAt: string;
}

export interface EvidenceSummary extends EvidenceItem {
  fileCount: number;
}

export interface SessionOption {
  id: number;
  sessionDate: string;
  subject: string;
}

const SELECT_ITEM = `SELECT e.id, e.case_id AS caseId, e.kind, e.title, e.description, e.collected_at AS collectedAt,
  e.location, e.source, e.surveillance_session_id AS surveillanceSessionId, e.site_lighting AS siteLighting,
  e.site_traffic AS siteTraffic, e.site_measurements AS siteMeasurements, e.created_at AS createdAt
  FROM evidence e`;

/** An item's details are stored exactly as entered; only an empty time becomes NULL. */
function params(input: EvidenceInput): unknown[] {
  return [
    input.kind,
    input.title,
    input.description,
    input.collectedAt === '' ? null : input.collectedAt,
    input.location,
    input.source,
    input.surveillanceSessionId,
    input.siteLighting,
    input.siteTraffic,
    input.siteMeasurements,
  ];
}

function checkTitle(input: EvidenceInput): void {
  if (input.title.trim() === '') throw new Error('Give the evidence a title.');
}

/** The case's evidence, newest collected first, optionally only one kind. */
export async function listEvidence(caseId: number, kind: EvidenceKind | 'all' = 'all'): Promise<EvidenceSummary[]> {
  const db = await getDb();
  const where = kind === 'all' ? '' : 'AND e.kind = $2';
  const args: unknown[] = kind === 'all' ? [caseId] : [caseId, kind];
  return db.select<EvidenceSummary>(
    `SELECT e.id, e.case_id AS caseId, e.kind, e.title, e.description, e.collected_at AS collectedAt,
      e.location, e.source, e.surveillance_session_id AS surveillanceSessionId, e.site_lighting AS siteLighting,
      e.site_traffic AS siteTraffic, e.site_measurements AS siteMeasurements, e.created_at AS createdAt,
      (SELECT COUNT(*) FROM evidence_files f WHERE f.evidence_id = e.id) AS fileCount
     FROM evidence e WHERE e.case_id = $1 ${where}
     ORDER BY (e.collected_at IS NULL), e.collected_at DESC, e.id DESC`,
    args,
  );
}

export async function getEvidence(id: number): Promise<EvidenceItem | null> {
  const db = await getDb();
  const rows = await db.select<EvidenceItem>(`${SELECT_ITEM} WHERE e.id = $1`, [id]);
  return rows[0] ?? null;
}

/** File names linked to an item, in the order they were linked. */
export async function listLinkedFiles(evidenceId: number): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ fileName: string }>(
    'SELECT file_name AS fileName FROM evidence_files WHERE evidence_id = $1 ORDER BY id',
    [evidenceId],
  );
  return rows.map((row) => row.fileName);
}

/** The files linked to every evidence item of a case, by evidence id, each list in the order linked. One statement for the whole case. */
export async function listLinkedFilesForCase(caseId: number): Promise<Map<number, string[]>> {
  const db = await getDb();
  const rows = await db.select<{ evidenceId: number; fileName: string }>(
    `SELECT f.evidence_id AS evidenceId, f.file_name AS fileName
     FROM evidence_files f JOIN evidence e ON e.id = f.evidence_id
     WHERE e.case_id = $1
     ORDER BY f.evidence_id, f.id`,
    [caseId],
  );
  const byItem = new Map<number, string[]>();
  for (const row of rows) {
    const list = byItem.get(row.evidenceId);
    if (list) list.push(row.fileName);
    else byItem.set(row.evidenceId, [row.fileName]);
  }
  return byItem;
}

export async function createEvidence(caseId: number, input: EvidenceInput): Promise<EvidenceItem> {
  checkTitle(input);
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO evidence (case_id, kind, title, description, collected_at, location, source,
       surveillance_session_id, site_lighting, site_traffic, site_measurements)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [caseId, ...params(input)],
  );
  const created = await getEvidence(result.lastInsertId);
  if (!created) throw new Error('The evidence was saved but could not be read back. Reopen the case to see it.');
  return created;
}

export async function updateEvidence(id: number, input: EvidenceInput): Promise<EvidenceItem> {
  checkTitle(input);
  const db = await getDb();
  const result = await db.execute(
    `UPDATE evidence SET kind = $2, title = $3, description = $4, collected_at = $5, location = $6, source = $7,
       surveillance_session_id = $8, site_lighting = $9, site_traffic = $10, site_measurements = $11
     WHERE id = $1`,
    [id, ...params(input)],
  );
  if (result.rowsAffected === 0) throw new Error('This evidence item no longer exists, so the changes were not saved.');
  const updated = await getEvidence(id);
  if (!updated) throw new Error('This evidence item no longer exists.');
  return updated;
}

/** Deletes the item and its file links. The files themselves are never touched. */
export async function deleteEvidence(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM evidence_files WHERE evidence_id = $1', [id]);
  await db.execute('DELETE FROM evidence WHERE id = $1', [id]);
}

export interface LinkResult {
  /** Names newly linked. */
  linked: string[];
  /** Names that were already linked, so nothing changed. */
  alreadyLinked: string[];
  /** Names that could not be linked, with the reason. */
  failed: { name: string; message: string }[];
}

/**
 * Links file names to an item. Linking a name twice does nothing the second
 * time. Each name is its own statement, so one failing does not stop the
 * rest; the result says exactly what happened to each.
 */
export async function linkFiles(evidenceId: number, names: string[]): Promise<LinkResult> {
  const db = await getDb();
  const result: LinkResult = { linked: [], alreadyLinked: [], failed: [] };
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    try {
      const done = await db.execute('INSERT OR IGNORE INTO evidence_files (evidence_id, file_name) VALUES ($1, $2)', [
        evidenceId,
        name,
      ]);
      (done.rowsAffected > 0 ? result.linked : result.alreadyLinked).push(name);
    } catch (error) {
      result.failed.push({ name, message: errorMessage(error) });
    }
  }
  return result;
}

/** Removes the link only. The file stays in the case folder. */
export async function unlinkFile(evidenceId: number, name: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM evidence_files WHERE evidence_id = $1 AND file_name = $2', [evidenceId, name]);
}

/** The case's surveillance sessions, newest first, for the optional link. */
export async function listSessionOptions(caseId: number): Promise<SessionOption[]> {
  const db = await getDb();
  return db.select<SessionOption>(
    `SELECT id, session_date AS sessionDate, subject FROM surveillance_sessions
     WHERE case_id = $1 ORDER BY session_date DESC, id DESC`,
    [caseId],
  );
}

// A linked name can be inside a subfolder (`Photos\\IMG_1.jpg`). Windows reads either slash the same way.
const comparable = (name: string) => name.replace(/\//g, '\\').toLowerCase();
const sameName = (a: string, b: string) => comparable(a) === comparable(b);

/**
 * Which linked names are not in the folder listing. Windows file names ignore
 * capital letters, so `PHOTO.jpg` matches `photo.jpg`. A sub-folder does not
 * count as the file. For files inside subfolders, pass a listing whose names
 * are from the case folder (`listCaseFilesDeep`).
 */
export function findMissingFiles(linked: string[], listing: FileEntry[]): Set<string> {
  const present = listing.filter((entry) => !entry.isDir).map((entry) => entry.name);
  return new Set(linked.filter((name) => !present.some((candidate) => sameName(candidate, name))));
}

/** Files in the folder that could still be linked (not folders, not already linked). */
export function linkableFiles(linked: string[], listing: FileEntry[]): FileEntry[] {
  return listing.filter((entry) => !entry.isDir && !linked.some((name) => sameName(name, entry.name)));
}
