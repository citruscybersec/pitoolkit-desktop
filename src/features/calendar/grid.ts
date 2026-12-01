// Date maths for the month grid, and how events are grouped into days.
//
// Everything works on year, month and day numbers. `Date.UTC` is used only as
// a calendar calculator (it never meets a time zone), so the days are the
// same wherever the computer is.

import type { CalendarEvent } from '../../shared/feature';

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

// A kind not listed here gets a name made from its id (see kindLabel in kinds.tsx).
export const EVENT_KIND_LABELS: Partial<Record<string, string>> = {
  task: 'Task',
  deadline: 'Deadline',
  court_date: 'Court date',
  event: 'Event',
  reminder: 'Reminder',
  update_due: 'Update due',
  meeting: 'Meeting',
  training: 'Training',
  license_renewal: 'License renewal',
};

export interface YearMonthDay {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function toIso(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Reads `YYYY-MM-DD`; null if it is not a real date. */
export function parseIso(iso: string): YearMonthDay | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 0 for Sunday to 6 for Saturday. */
export function weekday(iso: string): number {
  const ymd = parseIso(iso);
  if (!ymd) throw new Error(`"${iso}" is not a date.`);
  return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day)).getUTCDay();
}

/** The date `days` after `iso` (before, if negative). */
export function addDays(iso: string, days: number): string {
  const ymd = parseIso(iso);
  if (!ymd) throw new Error(`"${iso}" is not a date.`);
  const moved = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day + days));
  return toIso(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/** The month `delta` months from the given one, rolling over years. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The same day in another month; a day that does not exist there (31 in April) becomes the month's last day. */
export function shiftIsoByMonths(iso: string, delta: number): string {
  const ymd = parseIso(iso);
  if (!ymd) throw new Error(`"${iso}" is not a date.`);
  const target = shiftMonth(ymd.year, ymd.month, delta);
  return toIso(target.year, target.month, Math.min(ymd.day, daysInMonth(target.year, target.month)));
}

export interface GridDay {
  date: string;
  day: number;
  /** False for the days of the neighbouring months that fill the first and last week. */
  inMonth: boolean;
}

/** The weeks of a month, each of seven days from Sunday to Saturday. Only as many weeks as the month needs (four to six). */
export function monthGrid(year: number, month: number): GridDay[][] {
  const first = toIso(year, month, 1);
  const start = addDays(first, -weekday(first));
  const weekCount = Math.ceil((weekday(first) + daysInMonth(year, month)) / 7);
  const weeks: GridDay[][] = [];
  for (let w = 0; w < weekCount; w += 1) {
    const week: GridDay[] = [];
    for (let d = 0; d < 7; d += 1) {
      const date = addDays(start, w * 7 + d);
      const ymd = parseIso(date)!;
      week.push({ date, day: ymd.day, inMonth: ymd.year === year && ymd.month === month });
    }
    weeks.push(week);
  }
  return weeks;
}

/** First and last date shown by the grid, both inclusive. */
export function gridRange(year: number, month: number): { from: string; to: string } {
  const weeks = monthGrid(year, month);
  return { from: weeks[0][0].date, to: weeks[weeks.length - 1][6].date };
}

/** The seven days, Sunday to Saturday, of the week that holds `iso`. */
export function weekDates(iso: string): string[] {
  const start = addDays(iso, -weekday(iso));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** First and last date of the week that holds `iso`, both inclusive. */
export function weekRange(iso: string): { from: string; to: string } {
  const days = weekDates(iso);
  return { from: days[0], to: days[6] };
}

/** Untimed first, then by time, then by title. */
export function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const at = a.time ?? '';
  const bt = b.time ?? '';
  if (at !== bt) return at < bt ? -1 : 1;
  return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

/** Events by date, each day's events in display order. Events with an unreadable date are dropped. */
export function groupByDate(events: readonly CalendarEvent[]): Map<string, CalendarEvent[]> {
  const days = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    if (parseIso(event.date) === null) continue;
    const list = days.get(event.date);
    if (list) list.push(event);
    else days.set(event.date, [event]);
  }
  for (const list of days.values()) list.sort(compareEvents);
  return days;
}

/** What fits in a day's box and how many are left over. */
export function fitInDay(events: readonly CalendarEvent[], max: number): { shown: CalendarEvent[]; more: number } {
  // A "+N more" line takes the place of an entry, so a day never shows more than `max` lines.
  if (events.length <= max) return { shown: events.slice(), more: 0 };
  const shown = events.slice(0, Math.max(0, max - 1));
  return { shown, more: events.length - shown.length };
}

/** Keeps one copy of each event id, so a source that repeats itself does not double a date. */
export function uniqueById(events: readonly CalendarEvent[]): CalendarEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => (seen.has(event.id) ? false : (seen.add(event.id), true)));
}
