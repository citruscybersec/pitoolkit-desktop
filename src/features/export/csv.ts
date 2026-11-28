// Writing CSV files that open correctly in Excel and cannot run a formula.
//
// Every value goes through `writeCell`, the only place a cell is turned into
// text. The formula-safety rule lives there, so no column can forget it:
//
// - Text (anything typed by the PI or read from an email or document) that
//   begins with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading
//   apostrophe, so a spreadsheet shows it as text instead of running it.
// - Numbers the app itself produces are made with `int`, `money` and `hours`
//   below, which return a `Num`. A `Num` is written as it is, so a negative
//   discount stays a number. Nothing that came from outside can become a
//   `Num`: they only accept numbers, never text.

const BYTE_ORDER_MARK = '﻿';
const LINE_END = '\r\n';

/** A number the app produced, already formatted. Written without any change. */
export interface Num {
  readonly numeric: string;
}

/** What a cell can hold. A plain string is text and is always made formula-safe. */
export type Cell = string | Num | null | undefined;

function isNum(cell: Cell): cell is Num {
  return typeof cell === 'object' && cell !== null && 'numeric' in cell;
}

function num(text: string): Num {
  return Object.freeze({ numeric: text });
}

function wholeNumber(value: number, what: string): number {
  if (!Number.isSafeInteger(value)) throw new Error(`${what} is not a whole number: ${String(value)}.`);
  return value;
}

/** A whole number such as an id or a count of minutes. `null` is an empty cell. */
export function int(value: number | null | undefined): Cell {
  if (value === null || value === undefined) return '';
  return num(String(wholeNumber(value, 'A number in the export')));
}

/** Pads with zeros to two digits. */
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Whole cents as a plain decimal number: `1250` is `12.50`, `-500` is
 * `-5.00`. Whole-number arithmetic only; no division by 100.
 */
export function money(cents: number | null | undefined): Cell {
  if (cents === null || cents === undefined) return '';
  const value = wholeNumber(cents, 'An amount');
  const abs = Math.abs(value);
  const whole = (abs - (abs % 100)) / 100;
  return num(`${value < 0 ? '-' : ''}${whole}.${two(abs % 100)}`);
}

/**
 * Whole minutes as decimal hours with two decimals, a half hundredth rounded
 * up: `90` is `1.50`, `20` is `0.33`. Whole-number arithmetic only.
 */
export function hours(minutes: number | null | undefined): Cell {
  if (minutes === null || minutes === undefined) return '';
  const value = wholeNumber(minutes, 'A duration');
  const abs = Math.abs(value);
  const hundredths = Math.floor((abs * 100 + 30) / 60);
  const whole = (hundredths - (hundredths % 100)) / 100;
  return num(`${value < 0 ? '-' : ''}${whole}.${two(hundredths % 100)}`);
}

/** Characters that make a spreadsheet read a cell as a formula. */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/** The text of one cell, quoted and made formula-safe. The only place this is done. */
export function writeCell(cell: Cell): string {
  if (cell === null || cell === undefined) return '';
  // Numbers are written as they are; they never need quoting or an apostrophe.
  if (isNum(cell)) return cell.numeric;
  if (typeof cell !== 'string') throw new Error('A cell must be text or a number made by the export.');
  const text = FORMULA_TRIGGER.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One line of cells, without its line end. */
export function writeRow(cells: readonly Cell[]): string {
  return cells.map(writeCell).join(',');
}

/**
 * The text of a whole CSV file: a byte-order mark, the header row, then each
 * row, every line ending in CRLF. With no rows it is just the headings.
 */
export function csvText(headings: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const lines = [writeRow(headings)];
  for (const row of rows) {
    if (row.length !== headings.length) {
      throw new Error(`A row has ${row.length} values but the file has ${headings.length} columns.`);
    }
    lines.push(writeRow(row));
  }
  return BYTE_ORDER_MARK + lines.join(LINE_END) + LINE_END;
}

/** The file's bytes: UTF-8, starting with the byte-order mark that Excel looks for. */
export function csvBytes(headings: readonly string[], rows: readonly (readonly Cell[])[]): Uint8Array {
  return new TextEncoder().encode(csvText(headings, rows));
}

// ---------------------------------------------------------------------------
// Dates and yes/no, as text.

/** A stored date (`YYYY-MM-DD`) as it is; empty when there is none. */
export function date(value: string | null | undefined): string {
  return value ?? '';
}

/** A local date-time `YYYY-MM-DDTHH:MM` written `YYYY-MM-DD HH:MM`. Anything else is left as stored. */
export function dateTime(value: string | null | undefined): string {
  if (!value) return '';
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/.exec(value);
  return match ? `${match[1]} ${match[2]}` : value;
}

/** SQLite's UTC `YYYY-MM-DD HH:MM:SS` housekeeping value, cut to the minute. */
export function utcStamp(value: string | null | undefined): string {
  if (!value) return '';
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):\d{2}$/.exec(value);
  return match ? `${match[1]} ${match[2]}` : value;
}

export function yesNo(value: boolean | number | null | undefined): string {
  return value === true || value === 1 ? 'Yes' : 'No';
}
