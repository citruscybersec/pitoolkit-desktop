// How Today sorts the day's dates into overdue, today and the coming week.
// Dates are compared as `YYYY-MM-DD` text, which orders correctly, and the
// week is counted with year, month and day numbers so no time zone is involved.

import type { CalendarEvent } from '../../shared/feature';

export const UPCOMING_DAYS = 7;

export const KIND_LABELS: Record<CalendarEvent['kind'], string> = {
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

/** The date `days` after `iso`. */
export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(moved.getUTCFullYear()).padStart(4, '0')}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/**
 * Kinds of date that are something to finish, so they can be late. A court
 * date or an event simply happens on its day: once it is past it is not
 * overdue, it is over.
 */
export const FINISHABLE_KINDS: readonly CalendarEvent['kind'][] = ['task', 'deadline', 'reminder', 'update_due', 'license_renewal'];

export interface TodayGroups {
  /** Before today, something to finish and not done, oldest first. */
  overdue: CalendarEvent[];
  /** Dated today, including ones already done. */
  today: CalendarEvent[];
  /** After today up to and including seven days on. */
  upcoming: CalendarEvent[];
}

function compare(a: CalendarEvent, b: CalendarEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const at = a.time ?? '';
  const bt = b.time ?? '';
  if (at !== bt) return at < bt ? -1 : 1;
  return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

/**
 * Sorts events into the three groups. Only a task, deadline, reminder or
 * update due can be overdue, and never once done; a past court date or event
 * is left out. One dated after the week ahead is left out too.
 */
export function groupForToday(events: readonly CalendarEvent[], today: string): TodayGroups {
  const lastDay = addDays(today, UPCOMING_DAYS);
  const seen = new Set<string>();
  const groups: TodayGroups = { overdue: [], today: [], upcoming: [] };
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(event.date)) continue;
    if (event.date < today) {
      if (event.done !== true && FINISHABLE_KINDS.includes(event.kind)) groups.overdue.push(event);
    } else if (event.date === today) groups.today.push(event);
    else if (event.date <= lastDay) groups.upcoming.push(event);
  }
  groups.overdue.sort(compare);
  groups.today.sort(compare);
  groups.upcoming.sort(compare);
  return groups;
}
