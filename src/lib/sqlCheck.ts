// Checks every statement before it reaches either database, so the rules in
// AGENTS.md fail loudly in tests instead of quietly on the PI's computer.
//
// Why each rule exists, from how the desktop database layer behaves:
// - The desktop binds `$N` by its number. If the SQL names a `$N` beyond the
//   values given, it stops binding and leaves the rest NULL, so a missing
//   value would silently store NULL.
// - Numbers are sent as floating point, booleans would be stored as the text
//   `true`, and anything else (arrays, bytes) as JSON text. Only text, numbers
//   and null are safe.
// - Each statement may run on a different pooled connection, so a
//   transaction started with BEGIN could be left open on another connection.

export class SqlUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SqlUsageError';
  }
}

export type SqlValue = string | number | null;

export interface CheckedStatement {
  /** Each `$N` occurrence: where it sits in the SQL and its number. */
  placeholders: { start: number; end: number; index: number }[];
  /** The values to bind, with `undefined` turned into `null`. */
  values: SqlValue[];
}

const TRANSACTION_WORDS = new Set(['BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE']);

/**
 * Scans SQL for placeholders, skipping string literals, quoted identifiers
 * and comments, and checks it against the rules above.
 */
export function checkStatement(sql: string, params: readonly unknown[] = []): CheckedStatement {
  const placeholders: CheckedStatement['placeholders'] = [];
  let firstWord: string | null = null;
  let afterSemicolon = false;
  let i = 0;

  const fail = (message: string): never => {
    throw new SqlUsageError(`${message} SQL: ${sql.trim().slice(0, 200)}`);
  };

  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];

    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      // A doubled quote inside the literal is an escaped quote.
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      if (j >= sql.length) fail('The SQL has a quote that is never closed.');
      if (afterSemicolon) fail('Send one statement at a time.');
      firstWord ??= '';
      i = j + 1;
      continue;
    }
    if (c === '[') {
      const end = sql.indexOf(']', i + 1);
      if (end === -1) fail('The SQL has a "[" that is never closed.');
      if (afterSemicolon) fail('Send one statement at a time.');
      firstWord ??= '';
      i = end + 1;
      continue;
    }
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === ';') {
      afterSemicolon = true;
      i += 1;
      continue;
    }

    if (afterSemicolon) fail('Send one statement at a time.');

    if (c === '$') {
      const match = /^\$(\d+)(?![\w$])/.exec(sql.slice(i));
      if (!match) fail('Use numbered placeholders ($1, $2, …) only.');
      const index = Number(match![1]);
      if (index < 1) fail('Placeholders start at $1.');
      placeholders.push({ start: i, end: i + match![0].length, index });
      firstWord ??= '';
      i += match![0].length;
      continue;
    }
    if (c === '?' || ((c === ':' || c === '@') && /[A-Za-z_]/.test(next ?? ''))) {
      fail('Use numbered placeholders ($1, $2, …) only.');
    }

    if (/[A-Za-z_]/.test(c)) {
      const match = /^[A-Za-z_][\w]*/.exec(sql.slice(i))!;
      firstWord ??= match[0].toUpperCase();
      i += match[0].length;
      continue;
    }

    firstWord ??= '';
    i += 1;
  }

  if (firstWord === null) fail('The SQL is empty.');
  if (TRANSACTION_WORDS.has(firstWord!)) {
    fail(
      'Transactions are not available: each statement may run on a different connection. ' +
        'Write each step so a failure part-way leaves usable data.',
    );
  }

  const used = new Set(placeholders.map((p) => p.index));
  for (const index of used) {
    if (index > params.length) {
      fail(`The SQL uses $${index} but only ${params.length} value(s) were given.`);
    }
  }
  for (let n = 1; n <= params.length; n += 1) {
    if (!used.has(n)) fail(`Value ${n} was given but the SQL never uses $${n}.`);
  }

  const values = params.map((value, n): SqlValue => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) fail(`Value ${n + 1} is not a finite number.`);
      return value;
    }
    if (typeof value === 'boolean') {
      return fail(`Value ${n + 1} is a true/false value. Store 1 or 0 instead.`);
    }
    return fail(`Value ${n + 1} is a ${typeof value}. Only text, numbers and null can be stored.`);
  });

  return { placeholders, values };
}
