// Dates, times and names as they read in a document.
//
// Always US English and never the computer's own settings, so a document
// reads the same whichever computer made it: `November 24, 2026`, `2:15 PM`.
// Values the PI typed are local wall-clock values and are never shifted
// between time zones. A value that is not a real date is shown as stored,
// never silently dropped.

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function realDate(text: string): Date | null {
  const match = DATE.exec(text);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/** `2026-11-24` → `November 24, 2026`. Empty for none. */
export function longDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = realDate(value);
  return date ? `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}` : value;
}

/** `2026-11-24` → `Tuesday, November 24, 2026`. */
export function weekdayDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = realDate(value);
  return date ? `${WEEKDAYS[date.getDay()]}, ${longDate(value)}` : value;
}

/** `2026-11-24` → `Nov 24, 2026`, for narrow table columns. */
export function shortDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = realDate(value);
  return date ? `${SHORT_MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}` : value;
}

/** `14:15` → `2:15 PM`; `00:05` → `12:05 AM`. Empty for none. */
export function clockTime(value: string | null | undefined): string {
  if (!value) return '';
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return value;
  const hours = Number(match[1]);
  return `${hours % 12 === 0 ? 12 : hours % 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** A local `YYYY-MM-DDTHH:MM` split into its date and time for reading. Anything else is the date, as stored. */
export function dateTimeParts(value: string | null | undefined): { date: string; time: string } {
  if (!value) return { date: '', time: '' };
  const match = DATE_TIME.exec(value);
  if (!match || !realDate(value.slice(0, 10))) return { date: value, time: '' };
  const time = clockTime(value.slice(11, 16));
  if (time === value.slice(11, 16)) return { date: value, time: '' }; // not a real time
  return { date: longDate(value.slice(0, 10)), time };
}

/** `2026-11-24T14:15` → `November 24, 2026 at 2:15 PM`; a date alone → `November 24, 2026`. */
export function longDateTime(value: string | null | undefined): string {
  if (!value) return '';
  if (DATE.test(value)) return longDate(value);
  const { date, time } = dateTimeParts(value);
  return time ? `${date} at ${time}` : date;
}

/** Text as typed, without spaces or blank lines at either end; empty for none. */
export const text = (value: string | null | undefined): string => (value ?? '').replace(/\r\n?/g, '\n').trim();

/** Joins the non-blank parts with `separator`. */
export function joinParts(parts: readonly (string | null | undefined)[], separator: string): string {
  return parts.map(text).filter((part) => part !== '').join(separator);
}

/** The non-blank lines of typed text, trimmed. */
export function linesOf(value: string | null | undefined): string[] {
  return text(value)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Longest part of a file name made from typed text, so the whole name stays well within Windows' limits. */
const MAX_NAME_PART = 80;

/**
 * Makes typed text (a case title, a recipient's name) safe as part of a
 * Windows file name: characters Windows refuses become a dash, invisible
 * control and direction characters are removed, spaces are tidied, and
 * over-long text is shortened. Empty text gives `fallback`.
 */
export function fileNamePart(value: string, fallback: string): string {
  const cleaned = value
    // Control characters, and invisible characters that can disguise a name (see crates/casefiles).
    .replace(/[\u0000-\u001f\u007f­؜᠎​‎‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]/g, ' ')
    // Each run of refused characters, with the spaces around it, becomes one dash: `Smith v. Jones: "Appeal"` → `Smith v. Jones - Appeal`.
    .replace(/[\s<>:"/\\|?*]*[<>:"/\\|?*][\s<>:"/\\|?*]*/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.-]+$/g, '');
  // Counted in characters, not UTF-16 units, so an emoji or accented letter is never cut in half.
  const characters = Array.from(cleaned);
  const short = characters.length > MAX_NAME_PART ? characters.slice(0, MAX_NAME_PART).join('').replace(/[\s.-]+$/, '') : cleaned;
  return short === '' ? fallback : short;
}
