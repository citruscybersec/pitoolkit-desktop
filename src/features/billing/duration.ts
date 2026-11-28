// Reading the duration box on a time entry.
//
// The PI may type `1:30`, `1.5`, `90m` or `1h 30m` (and a few close variants,
// such as `2h`, `90 min` or `1 h 30 min`). Every form becomes whole minutes.
// A plain number is hours, like `1.5`.

import { MAX_ENTRY_MINUTES } from './amounts';

export type DurationResult = { ok: true; minutes: number } | { ok: false; message: string };

export const DURATION_HINT = 'For example 1:30, 1.5, 90m or 1h 30m';

const NOT_A_DURATION = 'Enter the time as hours and minutes, like 1:30, 1.5, 90m or 1h 30m.';

const HOURS = '(?:h|hr|hrs|hour|hours)';
const MINUTES = '(?:m|min|mins|minute|minutes)';

const CLOCK = /^(\d{1,3}):([0-5]\d)$/;
const DECIMAL_HOURS = new RegExp(`^(\\d{0,3})(?:\\.(\\d{1,2}))?(?:\\s*${HOURS})?$`);
const MINUTES_ONLY = new RegExp(`^(\\d{1,5})\\s*${MINUTES}$`);
const HOURS_AND_MINUTES = new RegExp(`^(\\d{1,3})\\s*${HOURS}\\s*(\\d{1,4})\\s*${MINUTES}?$`);

/** Reads a typed duration as whole minutes, or says plainly what is wrong with it. */
export function parseDuration(text: string): DurationResult {
  const value = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (value === '') return { ok: false, message: 'Enter how long the work took, like 1:30.' };

  let minutes: number | null = null;
  let plainHours: string | null = null;

  const clock = CLOCK.exec(value);
  const decimal = DECIMAL_HOURS.exec(value);
  const minutesOnly = MINUTES_ONLY.exec(value);
  const both = HOURS_AND_MINUTES.exec(value);

  if (clock) {
    minutes = Number(clock[1]) * 60 + Number(clock[2]);
  } else if (decimal && (decimal[1] !== '' || decimal[2] !== undefined)) {
    // Hours with up to two decimal places, held as hundredths of an hour so
    // nothing is a fraction: 1.5 is 150 hundredths, which is 90 minutes.
    const hundredths = Number(decimal[1] || '0') * 100 + Number((decimal[2] ?? '').padEnd(2, '0'));
    const product = hundredths * 60;
    const remainder = product % 100;
    minutes = (product - remainder) / 100 + (remainder >= 50 ? 1 : 0);
    if (!/h/.test(value)) plainHours = value;
  } else if (minutesOnly) {
    minutes = Number(minutesOnly[1]);
  } else if (both) {
    minutes = Number(both[1]) * 60 + Number(both[2]);
  }

  if (minutes === null) return { ok: false, message: NOT_A_DURATION };
  if (minutes === 0) return { ok: false, message: 'The time must be more than zero. Enter how long the work took.' };
  if (minutes > MAX_ENTRY_MINUTES) {
    if (plainHours !== null) {
      return {
        ok: false,
        message: `A plain number is read as hours, and ${plainHours} hours is more than one entry can hold. If you meant minutes, type ${plainHours}m.`,
      };
    }
    return { ok: false, message: 'One entry can be at most 24 hours. Record longer work as one entry for each day.' };
  }
  return { ok: true, minutes };
}

/** Minutes as text the duration box reads back exactly: `90` → `1:30`. */
export function durationInputText(minutes: number): string {
  if (!Number.isSafeInteger(minutes) || minutes < 0) return '';
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}
