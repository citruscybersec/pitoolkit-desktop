// Dates written out for the calendar's headings and labels.

import { parseIso } from './grid';

const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const monthTitle = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const asDate = (iso: string): Date | null => {
  const ymd = parseIso(iso);
  return ymd ? new Date(ymd.year, ymd.month - 1, ymd.day) : null;
};

/** "Monday, November 16, 2026", without a time zone shifting the day. */
export function longDateText(iso: string): string {
  const date = asDate(iso);
  return date ? longDate.format(date) : iso;
}

/** "November 2026". */
export function monthText(year: number, month: number): string {
  return monthTitle.format(new Date(year, month - 1, 1));
}

/** "Nov 15 – 21, 2026", or across months and years as the language writes it. */
export function weekText(from: string, to: string): string {
  const a = asDate(from);
  const b = asDate(to);
  if (!a || !b) return `${from} – ${to}`;
  return shortDate.formatRange(a, b);
}

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * A time short enough for a day of the month: "9am", "8:30pm"; in a language
 * that writes the 24-hour clock, as it writes it ("09:00").
 */
export function shortTime(hhmm: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return hhmm;
  const parts = clock.formatToParts(new Date(2000, 0, 1, Number(match[1]), Number(match[2])));
  const period = parts.find((part) => part.type === 'dayPeriod');
  if (!period) return parts.map((part) => part.value).join('');
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '';
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';
  return `${hour}${minute === '00' ? '' : `:${minute}`}${period.value.replace(/[\s.]/g, '').toLowerCase()}`;
}
