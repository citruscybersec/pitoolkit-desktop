// Surveillance sessions and their log entries. Times are local wall-clock
// values stored exactly as typed (`YYYY-MM-DD`, `YYYY-MM-DDTHH:MM`).

import { getDb, isForeignKeyViolation } from '../../lib/db';
import { errorMessage } from '../../lib/errors';
import { daysBetween, isValidDate, isValidDateTime, longDate } from './logic';

export interface SurveillanceSession {
  id: number;
  caseId: number;
  /** `YYYY-MM-DD`. */
  sessionDate: string;
  /** `YYYY-MM-DDTHH:MM`, or null. */
  startedAt: string | null;
  /** `YYYY-MM-DDTHH:MM`, or null while the session is still running. */
  endedAt: string | null;
  subject: string;
  location: string;
  investigator: string;
  conditions: string;
  summary: string;
}

/** A session with the number of entries in its log, for lists. */
export interface SessionListItem extends SurveillanceSession {
  entryCount: number;
}

export interface SessionInput {
  caseId: number;
  sessionDate: string;
  startedAt: string | null;
  endedAt: string | null;
  subject: string;
  location: string;
  investigator: string;
  conditions: string;
  summary: string;
}

export interface SessionEntry {
  id: number;
  sessionId: number;
  /** `YYYY-MM-DDTHH:MM`, as typed. */
  occurredAt: string;
  observation: string;
  location: string;
}

export interface EntryInput {
  sessionId: number;
  occurredAt: string;
  observation: string;
  location: string;
}

export const LIMITS = {
  subject: 200,
  location: 200,
  investigator: 200,
  conditions: 500,
  summary: 10000,
  observation: 4000,
} as const;

const SESSION_COLUMNS = `s.id, s.case_id AS caseId, s.session_date AS sessionDate, s.started_at AS startedAt,
  s.ended_at AS endedAt, s.subject, s.location, s.investigator, s.conditions, s.summary`;

function checkSession(input: SessionInput): void {
  if (!isValidDate(input.sessionDate)) throw new Error('The session date is not a real date.');
  if (input.startedAt !== null && !isValidDateTime(input.startedAt)) throw new Error('The start time is not valid.');
  if (input.endedAt !== null && !isValidDateTime(input.endedAt)) throw new Error('The end time is not valid.');
  const fields: [string, string, number][] = [
    ['The subject', input.subject, LIMITS.subject],
    ['The location', input.location, LIMITS.location],
    ['The investigator name', input.investigator, LIMITS.investigator],
    ['The conditions', input.conditions, LIMITS.conditions],
    ['The summary', input.summary, LIMITS.summary],
  ];
  for (const [name, value, max] of fields) {
    if (value.length > max) throw new Error(`${name} is too long. Keep it under ${max} characters.`);
  }
}

function checkEntry(input: Omit<EntryInput, 'sessionId'>): void {
  if (!isValidDateTime(input.occurredAt)) throw new Error('The time of this entry is not valid.');
  if (input.observation.trim() === '') throw new Error('Write what you observed before adding the entry.');
  if (input.observation.length > LIMITS.observation) {
    throw new Error(`The observation is too long. Keep it under ${LIMITS.observation} characters.`);
  }
  if (input.location.length > LIMITS.location) {
    throw new Error(`The location is too long. Keep it under ${LIMITS.location} characters.`);
  }
}

/** A case's sessions, newest first, each with its number of entries. */
export async function listSessions(caseId: number): Promise<SessionListItem[]> {
  const db = await getDb();
  return db.select<SessionListItem>(
    `SELECT ${SESSION_COLUMNS},
       (SELECT COUNT(*) FROM surveillance_entries e WHERE e.session_id = s.id) AS entryCount
     FROM surveillance_sessions s
     WHERE s.case_id = $1
     ORDER BY s.session_date DESC, COALESCE(s.started_at, '') DESC, s.id DESC`,
    [caseId],
  );
}

export async function getSession(id: number): Promise<SurveillanceSession | null> {
  const db = await getDb();
  const rows = await db.select<SurveillanceSession>(
    `SELECT ${SESSION_COLUMNS} FROM surveillance_sessions s WHERE s.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function createSession(input: SessionInput): Promise<SurveillanceSession> {
  checkSession(input);
  const db = await getDb();
  let id: number;
  try {
    const result = await db.execute(
      `INSERT INTO surveillance_sessions
         (case_id, session_date, started_at, ended_at, subject, location, investigator, conditions, summary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [input.caseId, input.sessionDate, input.startedAt, input.endedAt, input.subject, input.location,
        input.investigator, input.conditions, input.summary],
    );
    id = result.lastInsertId;
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new Error('This case no longer exists, so the session could not be saved.');
    throw error;
  }
  const created = await getSession(id);
  if (!created) throw new Error('The session was saved but could not be read back. Close it and open it again.');
  return created;
}

/**
 * Thrown when a session's date was changed, its entries were moved to the
 * new date, but the session itself could not then be saved. Nothing is
 * undone (there are no transactions); `finishSessionMove` does the rest.
 */
export class SessionMoveIncompleteError extends Error {
  constructor(
    public readonly sessionId: number,
    public readonly fromDate: string,
    public readonly input: Omit<SessionInput, 'caseId'>,
    public readonly entriesMoved: number,
    reason: string,
  ) {
    super(
      `The ${entriesMoved === 1 ? 'entry was' : `${entriesMoved} entries were`} moved to ${longDate(input.sessionDate)}, ` +
        `but the session itself could not be saved, so it still shows ${longDate(fromDate)} (${reason}). ` +
        'Until this is finished the log is wrong, so do not copy it. Press Finish the move to save the session. ' +
        'Do not change the date again before then, or the entries would be moved a second time.',
    );
    this.name = 'SessionMoveIncompleteError';
  }
}

const SESSION_UPDATE = `UPDATE surveillance_sessions
  SET session_date = $1, started_at = $2, ended_at = $3, subject = $4, location = $5,
      investigator = $6, conditions = $7, summary = $8
  WHERE id = $9 AND session_date = $10`;

const sessionParams = (id: number, input: Omit<SessionInput, 'caseId'>, currentDate: string) => [
  input.sessionDate, input.startedAt, input.endedAt, input.subject, input.location, input.investigator,
  input.conditions, input.summary, id, currentDate,
];

/**
 * Saves a session's details. If its date changes, every entry is moved by
 * the same number of whole days, so times of day and their order stay as
 * they were. The caller works out the new start and end from the new date.
 *
 * Two statements, as there are no transactions: first one `UPDATE` that
 * moves all the entries together, then the session row. Each only does
 * anything while the session still has its old date, so a repeat after
 * success changes nothing. If the first fails, nothing was changed; if the
 * second fails, `SessionMoveIncompleteError` says what was done and
 * `finishSessionMove` completes it.
 */
export async function updateSession(id: number, input: Omit<SessionInput, 'caseId'>): Promise<SurveillanceSession> {
  checkSession({ ...input, caseId: 0 });
  const current = await getSession(id);
  if (!current) throw new Error('This session no longer exists. It may have been deleted.');
  const db = await getDb();
  const days = daysBetween(current.sessionDate, input.sessionDate);
  if (days === 0) {
    const result = await db.execute(SESSION_UPDATE, sessionParams(id, input, current.sessionDate));
    if (result.rowsAffected === 0) throw new Error('This session was changed or deleted elsewhere. Close it and open it again.');
    return mustGetSession(id);
  }

  let moved: number;
  try {
    const result = await db.execute(
      `UPDATE surveillance_entries
       SET occurred_at = strftime('%Y-%m-%dT%H:%M', occurred_at, $2)
       WHERE session_id = $1
         AND EXISTS (SELECT 1 FROM surveillance_sessions WHERE id = $1 AND session_date = $3)`,
      [id, `${days > 0 ? '+' : ''}${days} days`, current.sessionDate],
    );
    moved = result.rowsAffected;
  } catch (error) {
    throw new Error(`The entries could not be moved to the new date, so nothing was changed. ${errorMessage(error)}`);
  }
  try {
    const result = await db.execute(SESSION_UPDATE, sessionParams(id, input, current.sessionDate));
    if (result.rowsAffected === 0) throw new Error('the session was changed or deleted elsewhere');
  } catch (error) {
    if (moved === 0) throw new Error(`The session was not saved, and nothing was changed. ${errorMessage(error)}`);
    throw new SessionMoveIncompleteError(id, current.sessionDate, input, moved, errorMessage(error));
  }
  return mustGetSession(id);
}

/** Finishes a move whose entries were moved but whose session row was not saved. Safe to repeat. */
export async function finishSessionMove(failed: SessionMoveIncompleteError): Promise<SurveillanceSession> {
  const db = await getDb();
  const result = await db.execute(SESSION_UPDATE, sessionParams(failed.sessionId, failed.input, failed.fromDate));
  if (result.rowsAffected === 0) {
    const now = await getSession(failed.sessionId);
    // Already finished (for example by an earlier try whose answer was lost).
    if (now && now.sessionDate === failed.input.sessionDate) return now;
    throw new Error('This session was changed or deleted elsewhere. Close it and open it again to check its date and entries.');
  }
  return mustGetSession(failed.sessionId);
}

async function mustGetSession(id: number): Promise<SurveillanceSession> {
  const session = await getSession(id);
  if (!session) throw new Error('This session no longer exists. It may have been deleted.');
  return session;
}

/** How many entries a session's log has. */
export async function countEntries(sessionId: number): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM surveillance_entries WHERE session_id = $1', [sessionId]);
  return Number(rows[0]?.n ?? 0);
}

/** How many evidence items point at a session. Deleting the session unlinks them; they are kept. */
export async function countLinkedEvidence(sessionId: number): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM evidence WHERE surveillance_session_id = $1', [sessionId]);
  return Number(rows[0]?.n ?? 0);
}

/** Sets only the end time (`null` reopens the session). */
export async function setSessionEnd(id: number, endedAt: string | null): Promise<void> {
  if (endedAt !== null && !isValidDateTime(endedAt)) throw new Error('The end time is not valid.');
  const db = await getDb();
  const result = await db.execute('UPDATE surveillance_sessions SET ended_at = $1 WHERE id = $2', [endedAt, id]);
  if (result.rowsAffected === 0) throw new Error('This session no longer exists. It may have been deleted.');
}

/** Deletes a session; its entries go with it. */
export async function deleteSession(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM surveillance_sessions WHERE id = $1', [id]);
}

/** A session's entries in time order; two in the same minute stay in the order they were added. */
export async function listEntries(sessionId: number): Promise<SessionEntry[]> {
  const db = await getDb();
  return db.select<SessionEntry>(
    `SELECT id, session_id AS sessionId, occurred_at AS occurredAt, observation, location
     FROM surveillance_entries WHERE session_id = $1
     ORDER BY occurred_at ASC, id ASC`,
    [sessionId],
  );
}

/** Every entry of every session of a case, by session id, each in time order. One statement for the whole case. */
export async function listEntriesForCase(caseId: number): Promise<Map<number, SessionEntry[]>> {
  const db = await getDb();
  const rows = await db.select<SessionEntry>(
    `SELECT e.id, e.session_id AS sessionId, e.occurred_at AS occurredAt, e.observation, e.location
     FROM surveillance_entries e JOIN surveillance_sessions s ON s.id = e.session_id
     WHERE s.case_id = $1
     ORDER BY e.session_id, e.occurred_at ASC, e.id ASC`,
    [caseId],
  );
  const bySession = new Map<number, SessionEntry[]>();
  for (const row of rows) {
    const list = bySession.get(row.sessionId);
    if (list) list.push(row);
    else bySession.set(row.sessionId, [row]);
  }
  return bySession;
}

export async function addEntry(input: EntryInput): Promise<SessionEntry> {
  checkEntry(input);
  const observation = input.observation.trim();
  const location = input.location.trim();
  const db = await getDb();
  let id: number;
  try {
    const result = await db.execute(
      'INSERT INTO surveillance_entries (session_id, occurred_at, observation, location) VALUES ($1, $2, $3, $4)',
      [input.sessionId, input.occurredAt, observation, location],
    );
    id = result.lastInsertId;
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw new Error('This session no longer exists, so the entry could not be saved.');
    }
    throw error;
  }
  return { id, sessionId: input.sessionId, occurredAt: input.occurredAt, observation, location };
}

export async function updateEntry(
  id: number,
  input: { occurredAt: string; observation: string; location: string },
): Promise<void> {
  checkEntry(input);
  const db = await getDb();
  const result = await db.execute(
    'UPDATE surveillance_entries SET occurred_at = $1, observation = $2, location = $3 WHERE id = $4',
    [input.occurredAt, input.observation.trim(), input.location.trim(), id],
  );
  if (result.rowsAffected === 0) throw new Error('This entry no longer exists. It may have been deleted.');
}

export async function deleteEntry(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM surveillance_entries WHERE id = $1', [id]);
}
