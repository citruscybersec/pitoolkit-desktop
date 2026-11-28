// Helpers for the tests: a small CSV reader that follows RFC 4180, so the
// tests read the files back the way a spreadsheet would, not with the same
// code that wrote them.

/** Reads CSV text (with or without a byte-order mark) into rows of cells. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        cell += ch;
      }
      i += 1;
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else {
      cell += ch;
    }
    i += 1;
  }
  if (quoted) throw new Error('The CSV ends inside a quoted value.');
  if (cell !== '' || row.length > 0) throw new Error('The CSV does not end with a line break.');
  return rows;
}

/** A file's rows as objects keyed by heading. */
export function asRecords(rows: string[][]): Record<string, string>[] {
  const [headings, ...data] = rows;
  return data.map((row) => Object.fromEntries(headings.map((heading, n) => [heading, row[n]])));
}
