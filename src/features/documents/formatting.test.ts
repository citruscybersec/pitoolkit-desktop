import { describe, expect, it } from 'vitest';

import { clockTime, dateTimeParts, fileNamePart, longDate, longDateTime, shortDate, weekdayDate } from './formatting';

describe('dates and times for reading', () => {
  it('writes dates out in full, in US English, without shifting the day', () => {
    expect(longDate('2026-11-24')).toBe('November 24, 2026');
    expect(longDate('2026-01-01')).toBe('January 1, 2026');
    expect(weekdayDate('2026-11-24')).toBe('Tuesday, November 24, 2026');
    expect(shortDate('2026-12-31')).toBe('Dec 31, 2026');
  });

  it('shows a value that is not a real date as stored, and nothing for none', () => {
    expect(longDate('2026-02-30')).toBe('2026-02-30');
    expect(longDate('soon')).toBe('soon');
    expect(longDate(null)).toBe('');
    expect(longDate('')).toBe('');
  });

  it('writes times on a 12-hour clock', () => {
    expect(clockTime('00:05')).toBe('12:05 AM');
    expect(clockTime('09:30')).toBe('9:30 AM');
    expect(clockTime('12:00')).toBe('12:00 PM');
    expect(clockTime('14:15')).toBe('2:15 PM');
    expect(clockTime('23:59')).toBe('11:59 PM');
    expect(clockTime('24:00')).toBe('24:00');
  });

  it('splits a stored date and time, and joins them for a sentence', () => {
    expect(dateTimeParts('2026-11-24T14:15')).toEqual({ date: 'November 24, 2026', time: '2:15 PM' });
    expect(dateTimeParts('2026-11-24T25:00')).toEqual({ date: '2026-11-24T25:00', time: '' });
    expect(dateTimeParts(null)).toEqual({ date: '', time: '' });
    expect(longDateTime('2026-11-24T14:15')).toBe('November 24, 2026 at 2:15 PM');
    expect(longDateTime('2026-11-24')).toBe('November 24, 2026');
  });
});

describe('fileNamePart', () => {
  it('turns characters Windows refuses into a dash, keeping the name readable', () => {
    expect(fileNamePart('Smith v. Jones: appeal', 'case')).toBe('Smith v. Jones - appeal');
    expect(fileNamePart('A/B\\C|D?E*F<G>H"I', 'case')).toBe('A - B - C - D - E - F - G - H - I');
    expect(fileNamePart('O’Brien & Peña-Ruiz, Jr.', 'x')).toBe('O’Brien & Peña-Ruiz, Jr');
  });

  it('removes control and invisible direction characters, which could disguise a name', () => {
    expect(fileNamePart('Jane‮cod.exe', 'x')).toBe('Jane cod.exe');
    expect(fileNamePart('Line one\nLine two\ttab', 'x')).toBe('Line one Line two tab');
    expect(fileNamePart('Zero​width', 'x')).toBe('Zero width');
  });

  it('never gives an empty name, a leading or trailing dot, or a path', () => {
    expect(fileNamePart('', 'recipient')).toBe('recipient');
    expect(fileNamePart('   ', 'recipient')).toBe('recipient');
    expect(fileNamePart('???', 'recipient')).toBe('recipient');
    expect(fileNamePart('..\\..\\Windows', 'x')).toBe('Windows');
    expect(fileNamePart('Report...', 'x')).toBe('Report');
  });

  it('shortens very long text without cutting a character in half', () => {
    const long = fileNamePart('😀'.repeat(200), 'x');
    expect(Array.from(long)).toHaveLength(80);
    expect(long).toBe('😀'.repeat(80));
    expect(fileNamePart(`${'a'.repeat(79)} b`, 'x')).toBe('a'.repeat(79));
  });
});
