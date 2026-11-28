import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatDateTime,
  formatMinutes,
  formatMoney,
  formatTime,
  nowLocalIso,
  parseMoney,
  todayIso,
} from './format';

describe('formatMoney', () => {
  it('formats whole cents as dollars', () => {
    expect(formatMoney(0)).toBe('$0.00');
    expect(formatMoney(5)).toBe('$0.05');
    expect(formatMoney(12500)).toBe('$125.00');
    expect(formatMoney(123456789)).toBe('$1,234,567.89');
    expect(formatMoney(-1050)).toBe('-$10.50');
  });

  it('shows nothing for a value that is not whole cents', () => {
    expect(formatMoney(10.5)).toBe('');
    expect(formatMoney(Number.NaN)).toBe('');
  });
});

describe('parseMoney', () => {
  it('reads typed amounts as whole cents without floating point drift', () => {
    expect(parseMoney('125')).toBe(12500);
    expect(parseMoney('$1,234.5')).toBe(123450);
    expect(parseMoney('0.29')).toBe(29);
    expect(parseMoney('19.99')).toBe(1999);
    expect(parseMoney('.5')).toBe(50);
    expect(parseMoney('7.')).toBe(700);
    expect(parseMoney('-5.25')).toBe(-525);
    expect(parseMoney('$-5')).toBe(-500);
  });

  it('tells an empty box from a wrong one', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('   ')).toBeNull();
    expect(parseMoney('abc')).toBe('invalid');
    expect(parseMoney('1.234')).toBe('invalid');
    expect(parseMoney('$')).toBe('invalid');
    expect(parseMoney('.')).toBe('invalid');
    expect(parseMoney('--5')).toBe('invalid');
    expect(parseMoney('1e3')).toBe('invalid');
  });
});

describe('formatMinutes', () => {
  it('writes hours and minutes', () => {
    expect(formatMinutes(0)).toBe('0 min');
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(90)).toBe('1 h 30 min');
    expect(formatMinutes(605)).toBe('10 h 5 min');
    expect(formatMinutes(-90)).toBe('-1 h 30 min');
  });
});

describe('dates', () => {
  const medium = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const mediumShort = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  it('formats a date as the local calendar day, never shifted by time zone', () => {
    expect(formatDate('2026-11-27')).toBe(medium.format(new Date(2026, 10, 27)));
    expect(formatDate('2026-01-01')).toBe(medium.format(new Date(2026, 0, 1)));
  });

  it('formats a local date-time as typed', () => {
    expect(formatDateTime('2026-11-27T14:05')).toBe(mediumShort.format(new Date(2026, 10, 27, 14, 5)));
  });

  it('leaves unreadable values as they are and shows nothing for missing ones', () => {
    expect(formatDate('2026-02-30')).toBe('2026-02-30');
    expect(formatDate('soon')).toBe('soon');
    expect(formatDate(null)).toBe('');
    expect(formatDateTime('2026-13-01T10:00')).toBe('2026-13-01T10:00');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatTime('25:00')).toBe('25:00');
  });

  it('gives today and now in local time', () => {
    const at = new Date(2026, 0, 5, 9, 7, 59);
    expect(todayIso(at)).toBe('2026-01-05');
    expect(nowLocalIso(at)).toBe('2026-01-05T09:07');
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(nowLocalIso()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });
});
