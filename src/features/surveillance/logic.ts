// The rules of a surveillance log, with no database and no screens, so they
// can be tested on their own. Times are local wall-clock values, never
// shifted between time zones: `YYYY-MM-DD` dates and `YYYY-MM-DDTHH:MM`
// date-times, kept exactly as typed.

import type { SessionEntry, SurveillanceSession } from './repo';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

const pad = (n: number) => String(n).padStart(2, '0');

/** True for a real calendar date written `YYYY-MM-DD` (2026-02-30 is not real). */
export function isValidDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** True for a real local date-time written `YYYY-MM-DDTHH:MM`. */
export function isValidDateTime(value: string): boolean {
  return DATE_TIME.test(value) && isValidDate(value.slice(0, 10));
}

/**
 * Reads a time the investigator typed and returns it as `HH:MM`, or `null`
 * if it is not a time. Accepts `21:30`, `9:05`, `2130` and `905`. A bare
 * hour such as `9` is refused: it could be a slip, and a wrong time in a
 * log is worse than a second try.
 */
export function parseTime(text: string): string | null {
  const trimmed = text.trim();
  const colon = /^(\d{1,2})[:.](\d{2})$/.exec(trimmed);
  const compact = /^(\d{1,2})(\d{2})$/.exec(trimmed);
  const match = colon ?? compact;
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${pad(hours)}:${pad(minutes)}`;
}

/** The date `days` after (or before, if negative) a `YYYY-MM-DD` date. */
export function addDays(date: string, days: number): string {
  const match = DATE.exec(date);
  if (!match) return date;
  const moved = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  return `${moved.getFullYear()}-${pad(moved.getMonth() + 1)}-${pad(moved.getDate())}`;
}

export const timeOf = (dateTime: string): string => dateTime.slice(11, 16);
export const dateOf = (dateTime: string): string => dateTime.slice(0, 10);

/** Whole days from one `YYYY-MM-DD` date to another (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const a = DATE.exec(from);
  const b = DATE.exec(to);
  if (!a || !b) return 0;
  const utc = (m: RegExpExecArray) => Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

/** A `YYYY-MM-DDTHH:MM` moved by whole days; the time of day is unchanged. */
export function shiftDateTime(dateTime: string, days: number): string {
  return `${addDays(dateOf(dateTime), days)}T${timeOf(dateTime)}`;
}

/**
 * The end of a session as a date-time, worked out from the session date and
 * the times typed: an end time earlier than the start time means the session
 * ran past midnight, so it falls on the next day. Nothing stored before is
 * kept, so the end always follows the session date.
 */
export function endDateTime(sessionDate: string, startTime: string | null, endTime: string): string {
  const nextDay = startTime !== null && endTime < startTime;
  return `${nextDay ? addDays(sessionDate, 1) : sessionDate}T${endTime}`;
}

/** Minutes from one `YYYY-MM-DDTHH:MM` to another on the wall clock, or null if either is not a real date-time. */
export function minutesBetween(from: string, to: string): number | null {
  if (!isValidDateTime(from) || !isValidDateTime(to)) return null;
  const minuteOfDay = (value: string) => Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16));
  return daysBetween(dateOf(from), dateOf(to)) * 1440 + minuteOfDay(to) - minuteOfDay(from);
}

/**
 * How long a session lasted, in whole minutes, from its start to its end.
 * Both are stored as full date-times (an end after midnight is already on
 * the next day; see `endDateTime`), so the length is simply the difference
 * on the wall clock. Null when the session has no start, no end yet, or an
 * end that is not after its start: such a session has no length, which is
 * not the same as a length of zero.
 */
export function sessionMinutes(session: Pick<SurveillanceSession, 'startedAt' | 'endedAt'>): number | null {
  if (session.startedAt === null || session.endedAt === null) return null;
  const minutes = minutesBetween(session.startedAt, session.endedAt);
  return minutes !== null && minutes > 0 ? minutes : null;
}

/** Why a session has no length, in plain words, or null when it has one. */
export function noLengthReason(session: Pick<SurveillanceSession, 'startedAt' | 'endedAt'>): string | null {
  if (sessionMinutes(session) !== null) return null;
  if (session.startedAt === null && session.endedAt === null) return 'No length: no start or end time';
  if (session.startedAt === null) return 'No length: no start time';
  if (session.endedAt === null) return 'No length: no end time yet';
  return 'No length: the end is not after the start';
}

/** `06:30` → `6:30 AM`; `00:05` → `12:05 AM`. Always a 12-hour clock in English, as in the documents. */
export function clockText(time: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return time;
  const hours = Number(match[1]);
  return `${hours % 12 === 0 ? 12 : hours % 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

/**
 * What a time entry for a session starts with, for the PI to check and
 * change before saving: the session date, its length and a description
 * such as `Surveillance, 6:30 AM to 10:15 AM`. Null for a session with no
 * length.
 */
export function timeEntryFromSession(
  session: Pick<SurveillanceSession, 'sessionDate' | 'startedAt' | 'endedAt'>,
): { workDate: string; minutes: number; description: string } | null {
  const minutes = sessionMinutes(session);
  if (minutes === null || session.startedAt === null || session.endedAt === null) return null;
  return {
    workDate: session.sessionDate,
    minutes,
    description: `Surveillance, ${clockText(timeOf(session.startedAt))} to ${clockText(timeOf(session.endedAt))}`,
  };
}

/**
 * The time a new log entry starts with, `HH:MM`, or null to follow the
 * clock. A session happening now (dated today, or dated yesterday and not
 * ended, so running past midnight) follows the clock. Any other session is
 * being written up afterwards, so the time starts just after the last
 * entry, or at the session's start when there is none yet; with neither,
 * it starts empty for the PI to type.
 */
export function suggestedEntryTime(
  session: Pick<SurveillanceSession, 'sessionDate' | 'startedAt' | 'endedAt'>,
  entries: readonly Pick<SessionEntry, 'id' | 'occurredAt'>[],
  now: string,
): string | null {
  const today = dateOf(now);
  if (session.sessionDate === today) return null;
  if (session.endedAt === null && addDays(session.sessionDate, 1) === today) return null;
  const sorted = sortEntries(entries);
  const last = sorted[sorted.length - 1];
  if (last) {
    const time = timeOf(last.occurredAt);
    const minute = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + 1) % 1440;
    return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
  }
  return session.startedAt !== null ? timeOf(session.startedAt) : '';
}

export interface SessionTotal {
  /** The lengths of the sessions that have one, added up. */
  minutes: number;
  /** Sessions counted in `minutes`. */
  counted: number;
  /** Sessions with no length, left out of `minutes`. */
  uncounted: number;
}

/** The total length of a case's sessions; sessions with no length are counted separately, never as zero. */
export function totalSessionMinutes(sessions: readonly Pick<SurveillanceSession, 'startedAt' | 'endedAt'>[]): SessionTotal {
  const total: SessionTotal = { minutes: 0, counted: 0, uncounted: 0 };
  for (const session of sessions) {
    const minutes = sessionMinutes(session);
    if (minutes === null) {
      total.uncounted += 1;
    } else {
      total.minutes += minutes;
      total.counted += 1;
    }
  }
  return total;
}

export interface EntryDateInput {
  /** The session's date, `YYYY-MM-DD`. */
  sessionDate: string;
  /** The session's start, or null if it has none. */
  startedAt: string | null;
  /** The session's end, or null while it is still running. */
  endedAt: string | null;
  /** The time typed in the quick-add row, `HH:MM`. */
  time: string;
  /** The local date and time now, `YYYY-MM-DDTHH:MM`. */
  now: string;
  /** True when the session already has an entry dated the day after the session date. */
  hasNextDayEntry?: boolean;
}

export interface EntryDate {
  occurredAt: string;
  /** True when the entry is put on the day after the session date. */
  nextDay: boolean;
  /**
   * True when the time typed is earlier than the start time, so the entry is
   * either just before the start or after midnight. The quick-add row then
   * lets the investigator choose the date.
   */
  ambiguous: boolean;
}

/**
 * Works out the full date and time for a time typed in the quick-add row.
 *
 * The rule: an entry goes on the session date, unless the time typed is
 * earlier than the session's start time and there is real evidence that the
 * session ran past midnight. The evidence is one of:
 *
 * 1. the session's end is on a later day, and the time typed is no later
 *    than the end time (or the end is two or more days on);
 * 2. the session has no end yet, and an entry is already dated the next day;
 * 3. the session has no end yet, its date is yesterday, and the time typed
 *    is not later than the time now (so it can only be after midnight).
 *
 * An entry is never put on the next day if that would be later than now.
 * Today's date on its own is never evidence: a session filled in days later
 * keeps its entries on its own date. A session with no start time never
 * moves an entry to the next day. An entry on the session date that is
 * earlier than the start is simply marked "before the session started".
 */
export function entryDateTime(input: EntryDateInput): EntryDate {
  const { sessionDate, startedAt, endedAt, time, now, hasNextDayEntry = false } = input;
  const sameDay = { occurredAt: `${sessionDate}T${time}`, nextDay: false };
  if (startedAt === null || time >= timeOf(startedAt)) return { ...sameDay, ambiguous: false };
  const nextDate = addDays(sessionDate, 1);
  let evidence: boolean;
  if (endedAt !== null) {
    const endDate = dateOf(endedAt);
    evidence = endDate > nextDate || (endDate === nextDate && time <= timeOf(endedAt));
  } else {
    evidence = hasNextDayEntry || (dateOf(now) === nextDate && time <= timeOf(now));
  }
  const nextDayAt = `${nextDate}T${time}`;
  if (evidence && nextDayAt <= now) return { occurredAt: nextDayAt, nextDay: true, ambiguous: true };
  return { ...sameDay, ambiguous: true };
}

/** `'before'` if the entry is timed before the session started, `'after'` if after it ended, otherwise `null`. */
export function outOfRange(
  occurredAt: string,
  session: Pick<SurveillanceSession, 'startedAt' | 'endedAt'>,
): 'before' | 'after' | null {
  if (session.startedAt && occurredAt < session.startedAt) return 'before';
  if (session.endedAt && occurredAt > session.endedAt) return 'after';
  return null;
}

/** Time order; two entries in the same minute keep the order they were added (lower id first). */
export function sortEntries<T extends Pick<SessionEntry, 'id' | 'occurredAt'>>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) =>
    a.occurredAt === b.occurredAt ? a.id - b.id : a.occurredAt < b.occurredAt ? -1 : 1,
  );
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** `2026-11-27` → `Friday, November 27, 2026`. Always English, so a copied log reads the same everywhere. */
export function longDate(date: string): string {
  const match = DATE.exec(date);
  if (!match || !isValidDate(date)) return date;
  const value = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return `${WEEKDAYS[value.getDay()]}, ${MONTHS[value.getMonth()]} ${value.getDate()}, ${value.getFullYear()}`;
}

/** A moment as text for the log: just the time on the session date, otherwise the date too. */
function momentText(dateTime: string, sessionDate: string): string {
  return dateOf(dateTime) === sessionDate ? timeOf(dateTime) : `${timeOf(dateTime)} on ${longDate(dateOf(dateTime))}`;
}

/** The log as plain text for a report: a header, one line per entry in time order, then the summary. */
export function buildLogText(caseTitle: string, session: SurveillanceSession, entries: readonly SessionEntry[]): string {
  const lines: string[] = ['SURVEILLANCE LOG', `Case: ${caseTitle}`, `Date: ${longDate(session.sessionDate)}`];
  const header: [string, string][] = [
    ['Subject', session.subject],
    ['Location', session.location],
    ['Investigator', session.investigator],
    ['Conditions', session.conditions],
  ];
  for (const [label, value] of header) if (value.trim() !== '') lines.push(`${label}: ${value}`);
  if (session.startedAt) lines.push(`Started: ${momentText(session.startedAt, session.sessionDate)}`);
  if (session.endedAt) lines.push(`Ended: ${momentText(session.endedAt, session.sessionDate)}`);
  lines.push('', 'LOG');
  const sorted = sortEntries(entries);
  if (sorted.length === 0) {
    lines.push('No entries were recorded.');
  } else {
    let currentDate = session.sessionDate;
    for (const entry of sorted) {
      const date = dateOf(entry.occurredAt);
      if (date !== currentDate) {
        lines.push('', longDate(date));
        currentDate = date;
      }
      const where = entry.location.trim() !== '' ? ` (${entry.location})` : '';
      lines.push(`${timeOf(entry.occurredAt)}  ${entry.observation}${where}`);
    }
  }
  if (session.summary.trim() !== '') lines.push('', 'SUMMARY', session.summary);
  return lines.join('\n');
}
