import { describe, expect, it } from 'vitest';

import { csvBytes, csvText, date, dateTime, hours, int, money, writeCell, yesNo } from './csv';
import { asRecords, parseCsv } from './testing';

describe('writing a CSV file', () => {
  it('starts with a UTF-8 byte-order mark and ends every line with CRLF', () => {
    const bytes = csvBytes(['A', 'B'], [['x', 'y'], ['z', 'w']]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    expect(text).toBe('﻿A,B\r\nx,y\r\nz,w\r\n');
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('quotes values with a comma, a quote or a line break, and doubles quotes', () => {
    expect(writeCell('plain')).toBe('plain');
    expect(writeCell('a,b')).toBe('"a,b"');
    expect(writeCell('say "hi"')).toBe('"say ""hi"""');
    expect(writeCell('line one\nline two')).toBe('"line one\nline two"');
    expect(writeCell('line one\r\nline two')).toBe('"line one\r\nline two"');
  });

  it('keeps accents, line breaks in notes and leading zeros when read back', () => {
    const notes = 'Café Zoë — “smart quotes”\nsecond line, with comma\r\nthird "quoted" line';
    const text = csvText(['Court case number', 'Notes'], [['000123', notes], ['26CV004512', '']]);
    expect(parseCsv(text)).toEqual([
      ['Court case number', 'Notes'],
      ['000123', notes],
      ['26CV004512', ''],
    ]);
  });

  it('writes only the headings for a file with no rows', () => {
    const text = csvText(['Case ID', 'Case title'], []);
    expect(text).toBe('﻿Case ID,Case title\r\n');
    expect(parseCsv(text)).toEqual([['Case ID', 'Case title']]);
  });

  it('refuses a row with the wrong number of values', () => {
    expect(() => csvText(['A', 'B'], [['only one']])).toThrow(/columns/);
  });

  it('writes empty cells for null and undefined', () => {
    expect(csvText(['A', 'B', 'C'], [[null, undefined, int(null)]])).toBe('﻿A,B,C\r\n,,\r\n');
  });
});

describe('formula safety', () => {
  it.each(['=', '+', '-', '@', '\t', '\r'])('puts an apostrophe before text starting with %j', (trigger) => {
    const hostile = `${trigger}SUM(A1:A9)`;
    expect(parseCsv(csvText(['Value'], [[hostile]]))[1]).toEqual([`'${hostile}`]);
  });

  it('applies to the headings too', () => {
    expect(parseCsv(csvText(['=bad'], []))).toEqual([["'=bad"]]);
  });

  it('leaves text that merely contains those characters alone', () => {
    expect(writeCell('a=b')).toBe('a=b');
    expect(writeCell('2026-11-27')).toBe('2026-11-27');
    expect(writeCell(' =not first')).toBe(' =not first');
    expect(writeCell('email@example.com')).toBe('email@example.com');
  });

  it('treats text that looks like a number as text, so it cannot skip the rule', () => {
    expect(writeCell('-5')).toBe("'-5");
    expect(writeCell('+1 916 555 0142')).toBe("'+1 916 555 0142");
  });

  it('writes a negative amount as a plain number with no apostrophe', () => {
    expect(writeCell(money(-1250))).toBe('-12.50');
    expect(writeCell(int(-3))).toBe('-3');
    expect(parseCsv(csvText(['Amount'], [[money(-500)]]))[1]).toEqual(['-5.00']);
  });

  it('refuses a bare number or boolean, so every number is made by the export', () => {
    expect(() => writeCell(5 as never)).toThrow();
    expect(() => writeCell(true as never)).toThrow();
  });
});

describe('numbers', () => {
  it('writes money exactly from whole cents', () => {
    expect(writeCell(money(1250))).toBe('12.50');
    expect(writeCell(money(0))).toBe('0.00');
    expect(writeCell(money(5))).toBe('0.05');
    expect(writeCell(money(-5))).toBe('-0.05');
    expect(writeCell(money(100))).toBe('1.00');
    expect(writeCell(money(123456789))).toBe('1234567.89');
    expect(writeCell(money(Number.MAX_SAFE_INTEGER))).toBe('90071992547409.91');
    expect(money(null)).toBe('');
  });

  it('refuses an amount that is not a whole number of cents', () => {
    expect(() => money(12.5)).toThrow();
    expect(() => money(Number.NaN)).toThrow();
  });

  it('writes decimal hours from whole minutes', () => {
    expect(writeCell(hours(90))).toBe('1.50');
    expect(writeCell(hours(60))).toBe('1.00');
    expect(writeCell(hours(20))).toBe('0.33');
    expect(writeCell(hours(45))).toBe('0.75');
    expect(writeCell(hours(1))).toBe('0.02');
    expect(writeCell(hours(24 * 60))).toBe('24.00');
  });

  it('writes yes and no, and dates as stored', () => {
    expect(yesNo(1)).toBe('Yes');
    expect(yesNo(0)).toBe('No');
    expect(yesNo(true)).toBe('Yes');
    expect(date('2026-03-01')).toBe('2026-03-01');
    expect(date(null)).toBe('');
    expect(dateTime('2026-03-01T14:05')).toBe('2026-03-01 14:05');
    expect(dateTime(null)).toBe('');
  });

  it('reads back as the records a spreadsheet would see', () => {
    const records = asRecords(parseCsv(csvText(['Amount', 'Note'], [[money(1250), '=1+1']])));
    expect(records).toEqual([{ Amount: '12.50', Note: "'=1+1" }]);
  });
});
