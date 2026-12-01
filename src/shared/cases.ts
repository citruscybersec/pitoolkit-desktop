// Cases: the records every feature hangs its work on.
//
// Cases are never deleted; they are closed. The free-text `client` and
// `jurisdiction` columns come from test build 0.1.0 and are kept, so screens
// should show them when the structured fields are empty.

import { getDb } from '../lib/db';
import { appFolderRefusal, folderIsInside, sameFolder } from '../lib/folders';
import { asSentence, errorMessage, PartlySavedError } from '../lib/errors';
import { describeError, locationOf, log } from '../lib/log';
import type { Created } from './arrivalNotice';

/**
 * The kind of matter a case is, one per case. Stored as the id; the list
 * lives here, not in the schema, so it can grow without a migration. A
 * stored id this version does not know reads as `not_set`.
 */
export const CASE_TYPES = [
  'civil',
  'insurance_defense',
  'criminal_defense',
  'domestic',
  'juvenile',
  'probate',
  'missing_person',
  'other',
  'not_set',
] as const;
export type CaseType = (typeof CASE_TYPES)[number];

export const CASE_TYPE_LABELS: Record<CaseType, string> = {
  civil: 'Civil',
  insurance_defense: 'Insurance defense',
  criminal_defense: 'Criminal defense',
  domestic: 'Domestic',
  juvenile: 'Juvenile',
  probate: 'Probate',
  missing_person: 'Missing person',
  other: 'Other',
  not_set: 'Not set',
};

/**
 * The services provided on a case, several per case: labels to sort and find
 * cases by. They do not feed invoices. Stored in `case_services` by id; a
 * stored id this version does not know is left out when read.
 */
export const CASE_SERVICES = [
  'service_of_process',
  'locate',
  'surveillance',
  'background_check',
  'interviews',
  'records_retrieval',
  'other',
] as const;
export type CaseService = (typeof CASE_SERVICES)[number];

export const CASE_SERVICE_LABELS: Record<CaseService, string> = {
  service_of_process: 'Service of process',
  locate: 'Locate',
  surveillance: 'Surveillance',
  background_check: 'Background check',
  interviews: 'Interviews and statements',
  records_retrieval: 'Records retrieval',
  other: 'Other',
};

/** The services in a stored JSON array, known ones only, each once, in the list's order. */
function servicesFrom(json: unknown): CaseService[] {
  let parsed: unknown = [];
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : [];
  } catch {
    parsed = [];
  }
  const found = new Set(Array.isArray(parsed) ? parsed : []);
  return CASE_SERVICES.filter((service) => found.has(service));
}

/** The services as one line of labels, in the list's order: "Service of process, Locate". */
export function servicesText(services: readonly CaseService[]): string {
  return CASE_SERVICES.filter((service) => services.includes(service)).map((service) => CASE_SERVICE_LABELS[service]).join(', ');
}

export const CASE_STATUSES = ['open', 'on_hold', 'closed'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const CASE_STATUS_LABELS: Record<CaseStatus, string> = {
  open: 'Open',
  on_hold: 'On hold',
  closed: 'Closed',
};

/** One row of `cases`, every column. */
export interface CaseRecord {
  id: number;
  title: string;
  /** Free text from test build 0.1.0. Prefer `clientContactId` for new cases. */
  client: string;
  /** Free text from test build 0.1.0. Prefer the `juris*` fields for new cases. */
  jurisdiction: string;
  folderPath: string;
  /** UTC, as SQLite writes it: `YYYY-MM-DD HH:MM:SS`. */
  createdAt: string;
  caseType: CaseType;
  status: CaseStatus;
  clientContactId: number | null;
  clientReference: string;
  jurisState: string;
  jurisCounty: string;
  jurisCourt: string;
  courtCaseNumber: string;
  /** `YYYY-MM-DD`. */
  dueDate: string | null;
  summary: string;
  /** Local `YYYY-MM-DDTHH:MM`, set when the case was closed. */
  closedAt: string | null;
  /** The services provided, in the list's order. Kept in `case_services`, not a column. */
  services: CaseService[];
}

/** The fields that are columns of `cases` and can be written. */
type WritableCaseFields = Omit<CaseRecord, 'id' | 'createdAt' | 'services'>;
/** Everything except `title` and `folderPath` is optional. */
export type NewCaseInput = Pick<WritableCaseFields, 'title' | 'folderPath'> &
  Partial<Omit<WritableCaseFields, 'title' | 'folderPath'>> & { services?: readonly CaseService[] };
export type CasePatch = Partial<WritableCaseFields> & { services?: readonly CaseService[] };

export interface CaseFilter {
  /** Omitted or `'all'`: every case. */
  status?: CaseStatus | 'all';
  /** Matches the title, client (free text or the linked contact's name), client reference and court case number, ignoring case. */
  search?: string;
  /** Omitted or `'all'`: every type. `not_set` also finds a type this version does not know. */
  caseType?: CaseType | 'all';
  /** Omitted or `'all'`: with or without any service. */
  service?: CaseService | 'all';
}

const COLUMNS: Record<keyof WritableCaseFields, string> = {
  title: 'title',
  client: 'client',
  jurisdiction: 'jurisdiction',
  folderPath: 'folder_path',
  caseType: 'case_type',
  status: 'status',
  clientContactId: 'client_contact_id',
  clientReference: 'client_reference',
  jurisState: 'juris_state',
  jurisCounty: 'juris_county',
  jurisCourt: 'juris_court',
  courtCaseNumber: 'court_case_number',
  dueDate: 'due_date',
  summary: 'summary',
  closedAt: 'closed_at',
};

const SELECT_CASE = `SELECT c.id, c.title, c.client, c.jurisdiction, c.folder_path AS folderPath,
  c.created_at AS createdAt, c.case_type AS caseType, c.status, c.client_contact_id AS clientContactId,
  c.client_reference AS clientReference, c.juris_state AS jurisState, c.juris_county AS jurisCounty,
  c.juris_court AS jurisCourt, c.court_case_number AS courtCaseNumber, c.due_date AS dueDate,
  c.summary, c.closed_at AS closedAt,
  (SELECT json_group_array(s.service) FROM case_services s WHERE s.case_id = c.id) AS servicesJson
FROM cases c`;

/** Escapes `%`, `_` and `\` so typed text is matched literally by `LIKE … ESCAPE '\'`. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The WHERE clause and parameters for a filter, shared by the list, the page and the count. */
function whereFor(filter: CaseFilter): { where: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status !== undefined && filter.status !== 'all') {
    if (!CASE_STATUSES.includes(filter.status)) throw new Error(`Unknown case status "${filter.status}".`);
    params.push(filter.status);
    where.push(`c.status = $${params.length}`);
  }
  if (filter.caseType !== undefined && filter.caseType !== 'all') {
    if (!CASE_TYPES.includes(filter.caseType)) throw new Error(`Unknown case type "${filter.caseType}".`);
    if (filter.caseType === 'not_set') {
      // A type this version does not know is shown as "Not set", so it is found as one too.
      params.push(JSON.stringify(CASE_TYPES.filter((type) => type !== 'not_set')));
      where.push(`c.case_type NOT IN (SELECT value FROM json_each($${params.length}))`);
    } else {
      params.push(filter.caseType);
      where.push(`c.case_type = $${params.length}`);
    }
  }
  if (filter.service !== undefined && filter.service !== 'all') {
    if (!CASE_SERVICES.includes(filter.service)) throw new Error(`Unknown service "${filter.service}".`);
    params.push(filter.service);
    where.push(`EXISTS (SELECT 1 FROM case_services s WHERE s.case_id = c.id AND s.service = $${params.length})`);
  }
  const search = filter.search?.trim() ?? '';
  if (search !== '') {
    params.push(likePattern(search));
    const p = `$${params.length}`;
    where.push(`(c.title LIKE ${p} ESCAPE '\\' OR c.client LIKE ${p} ESCAPE '\\'
      OR c.client_reference LIKE ${p} ESCAPE '\\' OR c.court_case_number LIKE ${p} ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM contacts k WHERE k.id = c.client_contact_id AND k.name LIKE ${p} ESCAPE '\\'))`);
  }
  return { where: where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '', params };
}

/**
 * Cases, newest first, every column. Reads the whole table: for a screen,
 * use `listCasePage` (one page of the case list) or `listCaseChoices` (ids,
 * titles and folders) instead.
 */
export async function listCases(filter: CaseFilter = {}): Promise<CaseRecord[]> {
  const { where, params } = whereFor(filter);
  const db = await getDb();
  const rows = await db.select<CaseRow>(`${SELECT_CASE}${where} ORDER BY c.id DESC`, params);
  return rows.map(normalise);
}

/** One row of the case list: what the list shows, with the linked client's name. */
export interface CaseListRow {
  id: number;
  title: string;
  /** Free text from test build 0.1.0, shown when no client contact is linked. */
  client: string;
  clientContactId: number | null;
  /** The linked client contact's name, if there is one. */
  clientName: string | null;
  caseType: CaseType;
  status: CaseStatus;
  dueDate: string | null;
  services: CaseService[];
}

/**
 * The first `limit` cases that match, newest first, and how many match in
 * all. Two statements, whatever the number of cases.
 */
export async function listCasePage(filter: CaseFilter, limit: number): Promise<{ rows: CaseListRow[]; total: number }> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Ask for at least one case.');
  const { where, params } = whereFor(filter);
  const db = await getDb();
  const [rows, count] = await Promise.all([
    db.select<Omit<CaseListRow, 'services'> & { servicesJson: string | null }>(
      `SELECT c.id, c.title, c.client, c.client_contact_id AS clientContactId, k.name AS clientName,
         c.case_type AS caseType, c.status, c.due_date AS dueDate,
         (SELECT json_group_array(s.service) FROM case_services s WHERE s.case_id = c.id) AS servicesJson
       FROM cases c LEFT JOIN contacts k ON k.id = c.client_contact_id${where}
       ORDER BY c.id DESC LIMIT $${params.length + 1}`,
      [...params, limit],
    ),
    db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM cases c${where}`, params),
  ]);
  return {
    rows: rows.map(({ servicesJson, ...row }) => ({
      ...row,
      caseType: CASE_TYPES.includes(row.caseType) ? row.caseType : 'not_set',
      status: CASE_STATUSES.includes(row.status) ? row.status : 'open',
      services: servicesFrom(servicesJson),
    })),
    total: count[0]?.n ?? 0,
  };
}

/** A case as a choice in a list, or for comparing folders: no long text. */
export type CaseChoice = Pick<CaseRecord, 'id' | 'title' | 'status' | 'folderPath'>;

/** Every case's id, title, status and folder, newest first. Small enough to read whole even with many thousands of cases. */
export async function listCaseChoices(filter: Pick<CaseFilter, 'status'> = {}): Promise<CaseChoice[]> {
  const { where, params } = whereFor({ status: filter.status });
  const db = await getDb();
  const rows = await db.select<CaseChoice>(
    `SELECT c.id, c.title, c.status, c.folder_path AS folderPath FROM cases c${where} ORDER BY c.id DESC`,
    params,
  );
  return rows.map((row) => ({ ...row, status: CASE_STATUSES.includes(row.status) ? row.status : 'open' }));
}

/** The titles of these cases, by id. One statement however many ids; ids with no case are left out. */
export async function caseTitlesFor(ids: Iterable<number>): Promise<Map<number, string>> {
  const wanted = [...new Set(ids)].filter((id) => Number.isSafeInteger(id));
  if (wanted.length === 0) return new Map();
  const db = await getDb();
  const rows = await db.select<{ id: number; title: string }>(
    'SELECT id, title FROM cases WHERE id IN (SELECT value FROM json_each($1))',
    [JSON.stringify(wanted)],
  );
  return new Map(rows.map((row) => [row.id, row.title]));
}

export async function getCase(id: number): Promise<CaseRecord | null> {
  const db = await getDb();
  const rows = await db.select<CaseRow>(`${SELECT_CASE} WHERE c.id = $1`, [id]);
  return rows.length > 0 ? normalise(rows[0]) : null;
}

/**
 * Thrown by `createCase` when the case was saved but reading it back failed.
 * Carries the new case's id, so a caller that retries can use the saved case
 * instead of creating a second one.
 */
export class CaseSavedButNotReadError extends Error {
  constructor(readonly caseId: number, cause?: unknown) {
    super('The case was saved but could not be read back. Reopen the case list to find it.', { cause });
    this.name = 'CaseSavedButNotReadError';
  }
}

// Folder paths are compared as Windows compares them (src/lib/folders.ts).
export { folderIsInside, sameFolder };

/** The case in `cases` linked to this folder, if there is one. */
export function caseLinkedTo<T extends Pick<CaseRecord, 'folderPath'>>(cases: readonly T[], folder: string): T | null {
  return cases.find((record) => sameFolder(record.folderPath, folder)) ?? null;
}

/**
 * The case already linked to this folder, open or closed, or `null`. A folder
 * belongs to one case: two cases sharing one would show each other's files.
 * `exceptCaseId` leaves out the case being edited.
 */
export async function findCaseByFolder(folder: string, exceptCaseId?: number): Promise<CaseRecord | null> {
  const all = await listCaseChoices();
  const linked = caseLinkedTo(all.filter((record) => record.id !== exceptCaseId), folder);
  return linked ? getCase(linked.id) : null;
}

/**
 * Why this folder cannot be a case's folder, in plain words, or `null` if it
 * can. Refused: a folder another case already has, and a folder that holds
 * other cases' folders (the place case folders are kept, picked by mistake;
 * its Files tab would show every case). `newCaseLocation` is the "new case
 * folders go in" setting, refused for the same reason even before any case
 * is inside it. Also refused: the app's own program and data folders
 * (`appFolderRefusal`). `exceptCaseId` leaves out the case being edited.
 */
export async function caseFolderRefusal(
  folder: string,
  options: { exceptCaseId?: number; newCaseLocation?: string | null } = {},
): Promise<string | null> {
  const appFolder = await appFolderRefusal(folder);
  if (appFolder) return appFolder;
  const others = (await listCaseChoices()).filter((record) => record.id !== options.exceptCaseId);
  const same = caseLinkedTo(others, folder);
  if (same) return folderTakenMessage(same);
  const inside = others.find((record) => folderIsInside(record.folderPath, folder));
  if (inside) {
    return `This folder holds the folder of the case “${inside.title}”, so it is where case folders are kept, not the folder of one case. Choose the folder of the one case.`;
  }
  if (options.newCaseLocation && sameFolder(options.newCaseLocation, folder)) {
    return 'This is the folder that new case folders are created in, not the folder of one case. Choose the folder of the one case.';
  }
  return null;
}

/** How many of a case's tasks are not done. Shown before a case is closed. */
export async function countOpenTasks(caseId: number): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM tasks WHERE case_id = $1 AND done_at IS NULL', [caseId]);
  return rows[0]?.n ?? 0;
}

/** What to tell the PI when the folder they chose already belongs to a case. */
export function folderTakenMessage(linked: Pick<CaseRecord, 'title'>): string {
  return `This folder is already linked to the case “${linked.title}”. Each case needs its own folder. Choose another folder, or open that case.`;
}

/** How a case was made, for the log: the New case form, Add an existing case, or email intake. */
export type CaseOrigin = 'new_case' | 'existing_folder' | 'intake';

/**
 * Creates a case. Only `title` and `folderPath` are required. If the case is
 * saved but cannot be read back, throws `CaseSavedButNotReadError` with its id.
 * Every new case is logged here, with its id and `origin` (never its title or folder).
 */
export async function createCase(input: NewCaseInput, origin?: CaseOrigin): Promise<Created<CaseRecord>> {
  const { services, ...columns } = input;
  const wanted = services === undefined ? undefined : checkedServices(services);
  // Always written: the schema's own default is an old type that means nothing now.
  const fields = checked({ caseType: 'not_set', ...columns }, true);
  const keys = Object.keys(fields) as (keyof WritableCaseFields)[];
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO cases (${keys.map((key) => COLUMNS[key]).join(', ')}) VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
    keys.map((key) => fields[key]),
  );
  const id = result.lastInsertId;
  let warning: string | undefined;
  if (wanted !== undefined && wanted.length > 0) {
    try {
      await writeServices(id, wanted);
    } catch (error) {
      // The case itself is saved, and a caller that saw an error would make
      // it again. So the caller carries on, and tells the PI with `warning`.
      log.warn('Case services not saved with the new case', { caseId: id, error: describeError(error) });
      warning = CASE_SERVICES_NOT_SAVED;
    }
  }
  log.info('Case created', {
    caseId: id,
    how: origin ?? 'unspecified',
    status: input.status ?? 'open',
    on: locationOf(input.folderPath) ?? 'elsewhere',
  });
  let created: CaseRecord | null;
  try {
    created = await getCase(id);
  } catch (error) {
    notifyCaseChanged(id);
    throw new CaseSavedButNotReadError(id, error);
  }
  notifyCaseChanged(id);
  if (!created) throw new CaseSavedButNotReadError(id);
  return warning === undefined ? created : { ...created, warning };
}

/** Said on the case's page when a new case's services could not be saved. */
export const CASE_SERVICES_NOT_SAVED =
  'The case was created, but its services were not saved. To add them, open the Overview tab and choose Edit.';

/** Changes the given fields of a case and returns the updated case. */
export async function updateCase(id: number, patch: CasePatch): Promise<CaseRecord> {
  const { services, ...columns } = patch;
  const wanted = services === undefined ? undefined : checkedServices(services);
  const fields = checked(columns, false);
  const keys = Object.keys(fields) as (keyof WritableCaseFields)[];
  if (keys.length > 0) {
    const db = await getDb();
    const result = await db.execute(
      `UPDATE cases SET ${keys.map((key, n) => `${COLUMNS[key]} = $${n + 1}`).join(', ')} WHERE id = $${keys.length + 1}`,
      [...keys.map((key) => fields[key]), id],
    );
    if (result.rowsAffected === 0) throw new Error('This case no longer exists.');
  }
  if (wanted !== undefined) {
    if (keys.length === 0 && !(await getCase(id))) throw new Error('This case no longer exists.');
    try {
      await writeServices(id, wanted);
    } catch (error) {
      if (keys.length > 0) notifyCaseChanged(id);
      const reason = asSentence(errorMessage(error));
      throw new PartlySavedError(
        keys.length > 0
          ? `The case’s other changes were saved, but its services may not all have been: ${reason} Check them and choose Save changes again.`
          : `The services may not all have been saved: ${reason} Check them and choose Save changes again.`,
        { cause: error },
      );
    }
  }
  const updated = await getCase(id);
  if (!updated) throw new Error('This case no longer exists.');
  if (keys.length > 0 || wanted !== undefined) notifyCaseChanged(id);
  return updated;
}

function checkedServices(services: readonly CaseService[]): CaseService[] {
  if (!Array.isArray(services)) throw new Error('The services must be a list.');
  for (const service of services) {
    if (!CASE_SERVICES.includes(service)) throw new Error(`Unknown service "${String(service)}".`);
  }
  return CASE_SERVICES.filter((service) => services.includes(service));
}

/**
 * Makes a case's services exactly `wanted`: two statements, each whole on
 * its own. The first adds what is missing, the second takes away what is no
 * longer wanted, so a failure between them leaves extra services, never
 * fewer. A service this version does not know is kept.
 */
async function writeServices(caseId: number, wanted: readonly CaseService[]): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT OR IGNORE INTO case_services (case_id, service)
     SELECT $1, value FROM json_each($2) WHERE EXISTS (SELECT 1 FROM cases WHERE id = $1)`,
    [caseId, JSON.stringify(wanted)],
  );
  await db.execute(
    `DELETE FROM case_services WHERE case_id = $1
       AND service IN (SELECT value FROM json_each($3)) AND service NOT IN (SELECT value FROM json_each($2))`,
    [caseId, JSON.stringify(wanted), JSON.stringify(CASE_SERVICES)],
  );
}

// Case screens listen for changes, so a header refreshes when a tab edits the case.
const listeners = new Set<(caseId: number) => void>();

/** Calls `listener` with the case's id after `createCase` or `updateCase` changes it. Returns an unsubscribe function. */
export function subscribeToCaseChanges(listener: (caseId: number) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyCaseChanged(caseId: number) {
  for (const listener of listeners) {
    try {
      listener(caseId);
    } catch (error) {
      console.error('A case change listener failed:', error);
    }
  }
}

function checked(input: CasePatch, creating: boolean): Partial<Record<keyof WritableCaseFields, unknown>> {
  const out: Partial<Record<keyof WritableCaseFields, unknown>> = {};
  for (const [key, value] of Object.entries(input) as [keyof WritableCaseFields, unknown][]) {
    if (!(key in COLUMNS)) throw new Error(`Cases have no field called "${key}".`);
    if (value === undefined) continue;
    out[key] = typeof value === 'string' && key !== 'summary' ? value.trim() : value;
  }
  if (creating || 'title' in out) {
    if (typeof out.title !== 'string' || out.title === '') throw new Error('Enter a title for the case.');
  }
  if (creating || 'folderPath' in out) {
    if (typeof out.folderPath !== 'string' || out.folderPath === '') throw new Error('Choose a folder for the case.');
  }
  if (out.caseType !== undefined && !CASE_TYPES.includes(out.caseType as CaseType)) {
    throw new Error(`Unknown case type "${String(out.caseType)}".`);
  }
  if (out.status !== undefined && !CASE_STATUSES.includes(out.status as CaseStatus)) {
    throw new Error(`Unknown case status "${String(out.status)}".`);
  }
  for (const key of ['client', 'jurisdiction', 'clientReference', 'jurisState', 'jurisCounty', 'jurisCourt', 'courtCaseNumber', 'summary'] as const) {
    if (key in out && typeof out[key] !== 'string') throw new Error(`The case's ${key} must be text.`);
  }
  for (const key of ['dueDate', 'closedAt'] as const) {
    if (out[key] === '') out[key] = null;
  }
  if (typeof out.dueDate === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(out.dueDate)) {
    throw new Error('The due date must be a date (YYYY-MM-DD).');
  }
  if (typeof out.closedAt === 'string' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(out.closedAt)) {
    throw new Error('The closed date must be a local date and time (YYYY-MM-DDTHH:MM).');
  }
  if (out.clientContactId !== undefined && out.clientContactId !== null && !Number.isSafeInteger(out.clientContactId)) {
    throw new Error('The client must be a contact id or none.');
  }
  return out;
}

type CaseRow = Omit<CaseRecord, 'services'> & { servicesJson: string | null };

/** Guards against a value the schema allows but the type does not (a row written by hand, or by a later version). */
function normalise({ servicesJson, ...row }: CaseRow): CaseRecord {
  return {
    ...row,
    caseType: CASE_TYPES.includes(row.caseType) ? row.caseType : 'not_set',
    status: CASE_STATUSES.includes(row.status) ? row.status : 'open',
    services: servicesFrom(servicesJson),
  };
}
