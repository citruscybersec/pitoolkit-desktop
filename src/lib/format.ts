// Turning stored values into text for the screen, and back.
//
// Money is whole cents and durations whole minutes, so everything here works
// on integers. Dates the PI entered are local wall-clock values and are never
// shifted between time zones.

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

export function formatTimestamp(ms: number): string {
  return ms > 0 ? dateTime.format(new Date(ms)) : '';
}

/** Formats a UTC `YYYY-MM-DD HH:MM:SS` value from the database (`created_at`) as a local date. */
export function formatDatabaseDate(value: string): string {
  const parsed = new Date(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(parsed.getTime()) ? value : dateOnly.format(parsed);
}

/** `123456` → `$1,234.56`; `-500` → `-$5.00`. */
export function formatMoney(cents: number): string {
  if (!Number.isSafeInteger(cents)) return '';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}$${dollars}.${rest}`;
}

/**
 * Reads a dollar amount typed by the PI (`1,234.5`, `$12`, `-5.25`) as whole
 * cents. Returns `null` for an empty box and `'invalid'` for anything else
 * that is not an amount, including more than two decimal places.
 */
export function parseMoney(text: string): number | null | 'invalid' {
  const cleaned = text.trim().replace(/,/g, '');
  if (cleaned === '') return null;
  const match = /^(-)?\$?(-)?(\d*)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match || (match[1] && match[2])) return 'invalid';
  const [, minusBefore, minusAfter, whole, fraction] = match;
  if (whole === '' && (fraction === undefined || fraction === '')) return 'invalid';
  const cents = Number(whole || '0') * 100 + Number((fraction ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return 'invalid';
  return minusBefore || minusAfter ? -cents : cents;
}

/** `90` → `1 h 30 min`; `60` → `1 h`; `45` → `45 min`. */
export function formatMinutes(minutes: number): string {
  if (!Number.isSafeInteger(minutes)) return '';
  const sign = minutes < 0 ? '-' : '';
  const abs = Math.abs(minutes);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  if (hours === 0) return `${sign}${rest} min`;
  return rest === 0 ? `${sign}${hours} h` : `${sign}${hours} h ${rest} min`;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

function localDate(year: string, month: string, day: string, hour = '0', minute = '0'): Date | null {
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  // Rejects values like 2026-02-30, which Date would roll over into March.
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) {
    return null;
  }
  return date;
}

/** `2026-11-27` → `Nov 27, 2026` (in the computer's own date style). Empty for null; unreadable values are shown as they are. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const match = DATE.exec(value);
  const date = match ? localDate(match[1], match[2], match[3]) : null;
  return date ? dateOnly.format(date) : value;
}

/** `2026-11-27T14:05` → `Nov 27, 2026, 2:05 PM`. Empty for null; unreadable values are shown as they are. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  const match = DATE_TIME.exec(value);
  const date = match ? localDate(match[1], match[2], match[3], match[4], match[5]) : null;
  return date ? dateTime.format(date) : value;
}

/** `14:05` → `2:05 PM` (in the computer's own time style). */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '';
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return value ?? '';
  return timeOnly.format(new Date(2000, 0, 1, Number(match[1]), Number(match[2])));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Today's local date as `YYYY-MM-DD`. */
export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The local date and time now, as `YYYY-MM-DDTHH:MM`. */
export function nowLocalIso(now: Date = new Date()): string {
  return `${todayIso(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}
