// Errors from the JavaScript engine carry values from the program in their
// messages, often unquoted, or quoted with quotes that themselves contain
// quotes. None of those values may reach the log: an engine message is kept
// only in a known form with its values taken out, and withheld otherwise.
//
// Each case makes the real error by running code with a distinctive value in
// it, so the messages are the engine's own words, not a copy of them.

import { describe, expect, it } from 'vitest';

import { describeError, describeUnknownError, scrub, stackFrames } from './log';

/** Runs `code`, which must throw, and returns what it threw. */
function thrown(code: () => unknown): unknown {
  try {
    code();
  } catch (error) {
    return error;
  }
  throw new Error('expected the code to throw');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** The value that must not appear, and the code that makes the engine put it in a message. */
const cases: { value: string; code: () => unknown; expected?: string }[] = [
  // The reviewer's examples.
  { value: 'Dana Whitfield', code: () => 'name' in ('Dana Whitfield' as Any), expected: "TypeError: Cannot use 'in' operator to search for … in …" },
  { value: "O'Brien", code: () => (undefined as Any)["O'Brien"], expected: 'TypeError: Cannot read properties of undefined (reading …)' },
  {
    value: "O'Brien & Co",
    code: () => {
      'use strict';
      ("O'Brien & Co" as Any).title = 1;
    },
    expected: 'TypeError: Cannot create property … on …',
  },
  { value: 'Dana Whitfield', code: () => BigInt('Dana Whitfield'), expected: 'SyntaxError: Cannot convert … to a BigInt' },
  // Invented in the same spirit.
  { value: 'Quartermaine Holdings', code: () => (null as Any)['Quartermaine Holdings'], expected: 'TypeError: Cannot read properties of null (reading …)' },
  {
    value: 'Ashgrove',
    code: () => {
      (null as Any).Ashgrove = 1;
    },
    expected: 'TypeError: Cannot set properties of null (setting …)',
  },
  { value: 'Zebulon Smith', code: () => ('Zebulon Smith' as Any)(), expected: 'TypeError: … is not a function' },
  { value: 'Harlow Street', code: () => new ('Harlow Street' as Any)(), expected: 'TypeError: … is not a constructor' },
  { value: '12 Elm Street', code: () => BigInt('12 Elm Street'), expected: 'SyntaxError: Cannot convert … to a BigInt' },
  { value: 'Priya Raman', code: () => JSON.parse('Priya Raman wrote'), expected: 'SyntaxError: Unexpected token …' },
  { value: "Ruth O'Malley", code: () => JSON.parse(`"Ruth O'Malley`) },
  {
    value: 'Delacroix',
    code: () => {
      const { Delacroix } = null as Any;
      return Delacroix;
    },
    expected: 'TypeError: Cannot destructure property …',
  },
  {
    value: 'Lindqvist',
    code: () => {
      'use strict';
      (Object.freeze({ Lindqvist: 1 }) as Any).Lindqvist = 2;
    },
    expected: 'TypeError: Cannot assign to read only property …',
  },
  {
    value: 'Tamsin Greaves',
    code: () => Object.defineProperty(Object.freeze({}), 'Tamsin Greaves', { value: 1 }),
    expected: 'TypeError (message withheld)',
  },
  { value: 'Okonkwo', code: () => new RegExp('Okonkwo('), expected: 'SyntaxError: Invalid regular expression …' },
  { value: 'Mbeki', code: () => new Intl.NumberFormat('en', { style: 'currency', currency: 'Mbeki' }), expected: 'RangeError (message withheld)' },
  { value: 'Brennan', code: () => 'Brennan'.repeat(-1), expected: 'RangeError (message withheld)' },
  { value: 'Fairweather Lane', code: () => (({ a: undefined }) as Any).a['Fairweather Lane'] },
  { value: "O'Malley & Daughters", code: () => 'name' in ("O'Malley & Daughters" as Any) },
  { value: 'Corbin Vance', code: () => (Symbol('Corbin Vance') as Any) + '', expected: 'TypeError: Cannot convert a Symbol value to a string' },
  // Libraries throw the engine's types with their own wording, built from data.
  { value: 'Ines Moreau', code: () => { throw new TypeError('Unknown tag: Ines Moreau'); }, expected: 'TypeError (message withheld)' },
  { value: 'Abernathy Trust', code: () => { throw new RangeError('No page for Abernathy Trust'); }, expected: 'RangeError (message withheld)' },
  { value: 'Haverford', code: () => { throw new Error('Haverford v. Haverford failed to save'); }, expected: 'Error (message withheld)' },
];

describe('errors from the JavaScript engine', () => {
  it.each(cases.map((c, i) => [i, c] as const))('case %i keeps the value out of the log', (_i, { value, code, expected }) => {
    const error = thrown(code);
    // describeError treats the engine's own types the same way; a plain Error is a file or database message, which it scrubs.
    const engine = error instanceof Error && error.name !== 'Error';
    for (const described of engine ? [describeUnknownError(error), describeError(error)] : [describeUnknownError(error)]) {
      expect(described, `"${value}" leaked in: ${described}`).not.toContain(value);
      // Not even a part of it.
      for (const part of value.split(/[\s'&.]+/).filter((p) => p.length >= 4)) {
        expect(described, `"${part}" leaked in: ${described}`).not.toContain(part);
      }
      if (expected) expect(described).toBe(expected);
    }
    // The stack is only frames: never the message line.
    const frames = stackFrames(error);
    expect(frames).not.toContain(value);
  });

  it('withholds an error whose type name was set from data', () => {
    const error = new Error('x');
    error.name = 'Dana Whitfield';
    expect(describeUnknownError(error)).toBe('Error (message withheld)');
  });

  it('never takes a message line that looks like a frame for a frame', () => {
    const error = new Error('at Whitfield (http://tauri.localhost/assets/index-AbC12.js:1:2)');
    error.stack = `Error: ${error.message}\n    at CaseHeader (http://tauri.localhost/assets/index-AbC12.js:40:1234)`;
    expect(stackFrames(error)).toBe('CaseHeader index-AbC12.js:40:1234');
    const multiline = new Error('first line\n    at Okafor (http://tauri.localhost/assets/index-AbC12.js:3:4)');
    multiline.stack = `Error: ${multiline.message}\n    at load (http://tauri.localhost/assets/index-AbC12.js:5:6)`;
    expect(stackFrames(multiline)).toBe('load index-AbC12.js:5:6');
  });
});

describe('email addresses', () => {
  it('are removed whole, whatever letters they use', () => {
    for (const [text, value] of [
      ['rodríguez@ejemplo.es wrote', 'rodr'],
      ['From josé.núñez@correo.mx today', 'jos'],
      ['müller@straße.de', 'ller'],
      ['Ελένη.Παππά@παράδειγμα.ελ', 'Ελένη'],
      ['jane.doe@quartermaine-law.example', 'jane'],
    ] as const) {
      const out = scrub(text);
      expect(out).toContain('[email]');
      expect(out, `"${value}" leaked in: ${out}`).not.toContain(value);
      expect(out).not.toContain('@');
    }
  });
});
