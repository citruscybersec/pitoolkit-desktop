import { getDb } from '../../lib/db';
import { nowLocalIso } from '../../lib/format';
import type { CalendarEvent, CalendarQueryOptions } from '../../shared/feature';
import { eventProblems, hasProblems, canBeDone, DONE_KINDS_SQL, OWN_EVENT_KINDS, ownEventKind, type OwnEvent, type OwnEventInput } from './logic';

const SELECT = `SELECT id, case_id AS caseId, title, kind, event_date AS eventDate, start_time AS startTime,
  end_time AS endTime, location, notes, done_at AS doneAt FROM calendar_events`;

function clean(input: OwnEventInput): OwnEventInput {
  if (!OWN_EVENT_KINDS.includes(input.kind)) throw new Error(`Unknown kind of event "${input.kind}".`);
  const problems = eventProblems(input);
  if (hasProblems(problems)) throw new Error(Object.values(problems)[0]);
  return {
    ...input,
    title: input.title.trim(),
    location: input.location.trim(),
    notes: input.notes.trim(),
    startTime: input.startTime === '' ? null : input.startTime,
    endTime: input.endTime === '' ? null : input.endTime,
  };
}

export async function getOwnEvent(id: number): Promise<OwnEvent | null> {
  const db = await getDb();
  const rows = await db.select<OwnEvent>(`${SELECT} WHERE id = $1`, [id]);
  return rows[0] ? { ...rows[0], kind: ownEventKind(rows[0].kind) } : null;
}

export async function createOwnEvent(input: OwnEventInput): Promise<void> {
  const v = clean(input);
  const db = await getDb();
  await db.execute(
    `INSERT INTO calendar_events (case_id, title, kind, event_date, start_time, end_time, location, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [v.caseId, v.title, v.kind, v.eventDate, v.startTime, v.endTime, v.location, v.notes],
  );
}

/** Saves changes. A done mark is kept only while the event is of a kind that can be done. */
export async function updateOwnEvent(id: number, input: OwnEventInput): Promise<void> {
  const v = clean(input);
  const db = await getDb();
  const result = await db.execute(
    `UPDATE calendar_events SET case_id = $1, title = $2, kind = $3, event_date = $4, start_time = $5,
       end_time = $6, location = $7, notes = $8,
       done_at = CASE WHEN $3 IN (${DONE_KINDS_SQL}) THEN done_at ELSE NULL END
     WHERE id = $9`,
    [v.caseId, v.title, v.kind, v.eventDate, v.startTime, v.endTime, v.location, v.notes, id],
  );
  if (result.rowsAffected === 0) throw new Error('This event no longer exists. It may have been deleted.');
}

export async function deleteOwnEvent(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM calendar_events WHERE id = $1', [id]);
}

/** Ticks a reminder, deadline or license renewal done, or takes the tick off. */
export async function setOwnEventDone(id: number, done: boolean): Promise<void> {
  const db = await getDb();
  const result = await db.execute(
    `UPDATE calendar_events SET done_at = $1 WHERE id = $2 AND kind IN (${DONE_KINDS_SQL})`,
    [done ? nowLocalIso() : null, id],
  );
  if (result.rowsAffected === 0) throw new Error('This event no longer exists, or cannot be ticked done.');
}

/**
 * The PI's own events dated from `from` to `to`, both inclusive. With
 * `openOnlyBefore`, events before that day are read only if they are a
 * deadline, reminder or license renewal not yet done (Today's overdue list), so years of past
 * events are not read.
 */
export async function listOwnEventDates(from: string, to: string, options: CalendarQueryOptions = {}): Promise<CalendarEvent[]> {
  const db = await getDb();
  const before = options.openOnlyBefore ?? null;
  // Only what a date on the calendar shows: no notes or place.
  const listed = 'SELECT id, case_id AS caseId, title, kind, event_date AS eventDate, start_time AS startTime, done_at AS doneAt FROM calendar_events';
  const rows = await db.select<Pick<OwnEvent, 'id' | 'caseId' | 'title' | 'kind' | 'eventDate' | 'startTime' | 'doneAt'>>(
    before === null
      ? `${listed} WHERE event_date >= $1 AND event_date <= $2 ORDER BY event_date, start_time, id`
      : `${listed} WHERE event_date >= $1 AND event_date <= $2
           AND (event_date >= $3 OR (done_at IS NULL AND kind IN (${DONE_KINDS_SQL})))
         ORDER BY event_date, start_time, id`,
    before === null ? [from, to] : [from, to, before],
  );
  return rows.map((row) => ({
    id: `calendar-${row.id}`,
    date: row.eventDate,
    ...(row.startTime ? { time: row.startTime } : {}),
    title: row.title,
    kind: ownEventKind(row.kind),
    ...(row.caseId !== null ? { caseId: row.caseId } : {}),
    link: `/calendar?date=${row.eventDate}`,
    ...(canBeDone(row.kind) ? { done: row.doneAt !== null } : {}),
  }));
}

/**
 * Where each of the PI's own events on one day takes place, by calendar date
 * id (`calendar-12`). Only for the day's rundown: the grid and Today do not
 * show places, so the range reads leave them out.
 */
export async function listOwnEventPlaces(date: string): Promise<Map<string, string>> {
  const db = await getDb();
  const rows = await db.select<{ id: number; location: string }>(
    "SELECT id, location FROM calendar_events WHERE event_date = $1 AND location <> ''",
    [date],
  );
  return new Map(rows.map((row) => [`calendar-${row.id}`, row.location]));
}

/** The due date of each case that is not closed (open or on hold), from `from` to `to` inclusive, as deadlines. */
export async function listCaseDueDates(from: string, to: string): Promise<CalendarEvent[]> {
  const db = await getDb();
  const rows = await db.select<{ id: number; title: string; dueDate: string }>(
    `SELECT id, title, due_date AS dueDate FROM cases
     WHERE status <> 'closed' AND due_date IS NOT NULL AND due_date >= $1 AND due_date <= $2
     ORDER BY due_date, id`,
    [from, to],
  );
  return rows.map((row) => ({
    id: `case-due-${row.id}`,
    date: row.dueDate,
    title: 'Case due date',
    kind: 'deadline' as const,
    caseId: row.id,
    link: `/cases/${row.id}/overview`,
  }));
}

/** Everything this feature puts on the calendar. */
export async function listCalendarEvents(from: string, to: string, options: CalendarQueryOptions = {}): Promise<CalendarEvent[]> {
  const [own, due] = await Promise.all([listOwnEventDates(from, to, options), listCaseDueDates(from, to)]);
  return [...own, ...due];
}
