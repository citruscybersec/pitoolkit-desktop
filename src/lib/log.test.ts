import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearSessionLogForTests,
  currentRoute,
  describeError,
  describeUnknownError,
  localStamp,
  locationOf,
  log,
  MEMORY_LINES,
  scrub,
  sessionLogLines,
  stackFrames,
} from './log';

// Names and places that must never survive the scrubber.
const SECRETS = ['Quartermaine', 'Zebulon', 'Philomena', 'Ashgrove', 'Divorce', 'Surveillance log', 'Elm Street', 'jane.doe'];
const expectNoSecret = (text: string) => {
  for (const secret of SECRETS) expect(text, `"${secret}" leaked in: ${text}`).not.toContain(secret);
};

describe('scrub', () => {
  it('leaves text with nothing sensitive in it unchanged', () => {
    for (const text of [
      'UNIQUE constraint failed: invoices.number',
      'The records database could not be opened. Close the app and open it again.',
      'error returned from database: (code: 2067) UNIQUE constraint failed: contacts.email',
      "PIToolkit's files can't be moved aside; the records are as they were.",
      'Records format 10; this version understands up to format 9.',
      'Access is denied. (os error 5)',
      'Saved 3 files on 2026-11-27.',
      'Cannot read properties of undefined',
      'WebView2 131.0.2903.70',
    ]) {
      expect(scrub(text)).toBe(text);
    }
  });

  it('hides Windows paths, keeping only the drive', () => {
    expect(scrub('The folder "Z:\\Cases\\Zebulon Quartermaine" cannot be reached.')).toBe(
      'The folder "[path on Z:]" cannot be reached.',
    );
    // Unquoted, with spaces: everything from the path on is hidden.
    expect(scrub('Could not move C:\\Users\\Philomena Ashgrove\\AppData\\x.db already exists')).toBe('Could not move [path on C:]');
    expect(scrub('Lower case drive c:/Cases/Quartermaine/a.pdf')).toBe('Lower case drive [path on C:]');
  });

  it('hides network paths, keeping only the server and share', () => {
    expect(scrub('Could not use "\\\\nas01\\cases\\Quartermaine (2)\\photo.jpg": Access is denied.')).toBe(
      'Could not use "[path on \\\\nas01\\cases]": Access is denied.',
    );
    expect(scrub('Offline: \\\\nas01\\cases\\Ashgrove Divorce\\notes.docx')).toBe('Offline: [path on \\\\nas01\\cases]');
  });

  it('hides forward-slash and relative paths', () => {
    expect(scrub('Not found: /home/jane/Quartermaine files/a.txt')).toBe('Not found: [path]');
    expect(scrub('Missing (~/Cases/Ashgrove)')).toBe('Missing ([path]');
    expect(scrub('Open ./Zebulon/notes.txt')).toBe('Open [path]');
    expect(scrub('Cases\\Quartermaine\\photo.jpg is missing')).toBe('[path]');
    // Not paths: a fraction and "and/or" are left alone.
    expect(scrub('Use 1/2 and/or more')).toBe('Use 1/2 and/or more');
  });

  it('hides quoted names, in every kind of quote, but not apostrophes', () => {
    expect(scrub('"Philomena Ashgrove" is a person, not an organization.')).toBe('"[hidden]" is a person, not an organization.');
    expect(scrub('Enter a description, for example “Surveillance log, Elm Street”.')).toBe('Enter a description, for example "[hidden]".');
    expect(scrub("The contact 'Zebulon' and ‘Quartermaine’ can't be saved")).toBe("The contact '[hidden]' and '[hidden]' can't be saved");
    expect(scrub('«Ashgrove» said')).toBe('"[hidden]" said');
    // A quote that is never closed hides the rest of the line.
    expect(scrub('Bad name "Zebulon Quartermaine and more')).toBe('Bad name [hidden]');
  });

  it('hides file names, with spaces and dots, quoted or not', () => {
    expect(scrub('A file named "Quartermaine v. Ashgrove (final).docx" exists.')).toBe('A file named "[file .docx]" exists.');
    expect(scrub('Could not attach Ashgrove Divorce Photos.v2.JPG to the case')).toBe('Could not attach [file .jpg] to the case');
    // The capitalised words before a file name may be part of it, so they go too.
    expect(scrub('Saved Quartermaine_notes.final.pdf')).toBe('[file .pdf]');
  });

  it('hides email addresses, links and long numbers', () => {
    expect(scrub('Sent to jane.doe@quartermaine-law.example today')).toBe('Sent to [email] today');
    expect(scrub('See https://quartermaine.example/case?id=4 now')).toBe('See [link] now');
    expect(scrub('Call (916) 555-0142 or +1 916 555 0178')).toBe('Call ([number] or [number]');
    // Short numbers (ids, counts, error codes) stay.
    expect(scrub('Case 12 has 3 files (code: 2067)')).toBe('Case 12 has 3 files (code: 2067)');
  });

  it('gives the same result when run twice', () => {
    for (const text of [
      'Could not use "\\\\nas01\\cases\\Quartermaine\\a.pdf": x',
      'The folder "Z:\\Quartermaine" cannot be reached.',
      'Mail jane.doe@x.example about "Ashgrove.docx"',
    ]) {
      const once = scrub(text);
      expect(scrub(once)).toBe(once);
    }
  });

  it('copes with anything it is given', () => {
    expect(scrub(undefined)).toBe('');
    expect(scrub(null)).toBe('');
    expect(scrub(42)).toBe('42');
    expect(scrub('a\u0001b\u0002c')).toBe('a b c');
    expect(scrub('x'.repeat(5000)).length).toBeLessThanOrEqual(601);
  });

  // The app's own messages: every message in the Rust crates, with each
  // placeholder filled by the worst it could hold, and messages the screens
  // build. None may leak a name or a path.
  it('lets no name or path through in any of the app’s own error messages', () => {
    const rustMessages: string[] = [];
    for (const crate of ['casefiles', 'dbfiles']) {
      const source = readFileSync(join(process.cwd(), 'crates', crate, 'src', 'lib.rs'), 'utf8');
      const code = source.slice(0, source.indexOf('#[cfg(test)]'));
      for (const match of code.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
        const literal = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        // Messages are sentences: a capital letter, then words.
        if (!/^[A-Z(][a-z']* /.test(literal) && !/^\{/.test(literal)) continue;
        rustMessages.push(literal);
      }
    }
    expect(rustMessages.length).toBeGreaterThan(30);

    const fill = (message: string) =>
      message.replace(/\{([a-z_]*)(?::[^}]*)?\}/g, (_m, name: string) =>
        name === 'e' || name === 'error' || name === 'detail'
          ? 'C:\\Users\\Philomena Ashgrove\\AppData\\Roaming\\pitoolkit-before-restore-1.db already exists (os error 183)'
          : name === 'name' || name === 'file_name'
            ? 'Quartermaine Divorce Surveillance log.docx'
            : '\\\\nas01\\cases\\Zebulon Quartermaine\\Ashgrove Divorce',
      );

    const screenMessages = [
      `The folder "Z:\\Cases\\Zebulon Quartermaine" cannot be reached. If it is on a network drive, check that the drive is connected.`,
      `A folder named "Zebulon Quartermaine" already exists there. Link the existing folder, or change the case title.`,
      `The file "Z:\\Cases\\Ashgrove\\Surveillance log.docx" could not be found. It may have been moved or renamed.`,
      `Preview can only read files saved since this page was opened. "Surveillance log.docx" was not.`,
      `The backup folder "\\\\nas01\\backups\\Ashgrove" cannot be reached. If it is on a network drive, check that you are in the office or connected by VPN, then try again.`,
      `A backup named "pitoolkit-backup-2026-11-27-140507.db" already exists, because one was made in this same second.`,
      `The backup could not be written to "Z:\\Quartermaine". If an unfinished file named "x.db" is there, it is not a good backup. (disk I/O error)`,
      `"Philomena Ashgrove" is a person, not an organization.`,
      `Unexpected token 'Z', "Zebulon Quartermaine" is not valid JSON`,
      `Enter a description, for example “Surveillance log, Elm Street”.`,
    ];

    for (const message of [...rustMessages.map(fill), ...screenMessages]) {
      expectNoSecret(scrub(message));
    }
  });
});

describe('locationOf', () => {
  it('gives the drive or share only', () => {
    expect(locationOf('z:\\Cases\\Quartermaine')).toBe('Z:');
    expect(locationOf('Z:')).toBe('Z:');
    expect(locationOf('\\\\nas01\\cases\\Quartermaine')).toBe('\\\\nas01\\cases');
    expect(locationOf('//nas01/cases/Quartermaine')).toBe('\\\\nas01\\cases');
    expect(locationOf('/home/jane')).toBeNull();
    expect(locationOf('Quartermaine')).toBeNull();
  });
});

describe('describing errors', () => {
  it('names the kind of error and scrubs its message', () => {
    // An engine error's message is never scrubbed and kept: it is withheld unless it is a known one.
    const error = new TypeError('Cannot read "Quartermaine" of undefined');
    expect(describeError(error)).toBe('TypeError (message withheld)');
    const db = new Error('UNIQUE constraint failed: "Quartermaine"');
    db.name = 'DbError';
    expect(describeError(db)).toBe('DbError: UNIQUE constraint failed: "[hidden]"');
    expect(describeError('The folder "Z:\\Ashgrove" cannot be reached.')).toBe('Message: The folder "[path on Z:]" cannot be reached.');
    expect(describeError(undefined)).toBe('undefined');
  });

  it('keeps no message written by a feature for errors from an unknown place', () => {
    // A feature could write "Invoice for Zebulon Quartermaine failed", which no scrubber could recognise.
    expect(describeUnknownError(new Error('Invoice for Zebulon Quartermaine failed'))).toBe('Error (message withheld)');
    expect(describeUnknownError('Zebulon')).toBe('Message (message withheld)');
    // A database error that nothing caught: the database layer has already logged it with its message.
    const db = new Error('UNIQUE constraint failed: invoices.number');
    db.name = 'DbError';
    expect(describeUnknownError(db)).toBe('DbError (message withheld)');
    expect(describeUnknownError(new RangeError('Invalid time value'))).toBe('RangeError: Invalid time value');
  });

  it('keeps only stack frames, as function and file names', () => {
    const error = new Error('Zebulon Quartermaine');
    error.stack = [
      'Error: Zebulon Quartermaine',
      '    at CaseHeader (http://tauri.localhost/assets/index-AbC12.js:40:1234)',
      '    at renderWithHooks (http://localhost:1444/node_modules/.vite/deps/react-dom.js?v=1:10:20)',
      '    at http://tauri.localhost/assets/index-AbC12.js:1:99',
      '    at C:\\Users\\Ashgrove\\file.txt:1:2',
      '    at C:\\Users\\Ashgrove\\app.js:1:2',
      '    at grab (https://Ashgrove.example/steal.js:3:4)',
      '    at chrome-extension://abc/Ashgrove.js:5:6',
      'loadCase@http://tauri.localhost/assets/index-AbC12.js:7:8',
    ].join('\n');
    const frames = stackFrames(error);
    expect(frames).toBe(
      'CaseHeader index-AbC12.js:40:1234 < renderWithHooks react-dom.js:10:20 < (anonymous) index-AbC12.js:1:99 < loadCase index-AbC12.js:7:8',
    );
    expectNoSecret(frames);
    expect(stackFrames('not an error')).toBe('');
  });

  it('gives the route without its query or any free text', () => {
    vi.stubGlobal('window', { location: { hash: '#/cases/12/files?search=Quartermaine' } });
    expect(currentRoute()).toBe('#/cases/12/files');
    vi.stubGlobal('window', { location: { hash: '#/contacts/Zebulon%20Quartermaine' } });
    expect(currentRoute()).toBe('#/contacts/:text');
    vi.unstubAllGlobals();
  });
});

describe('log', () => {
  beforeEach(() => {
    clearSessionLogForTests();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('writes to the console in tests and keeps the line for this session', () => {
    log.warn('A file call failed', { operation: 'listCaseFiles', caseId: 12, ok: false, skipped: undefined });
    expect(console.warn).toHaveBeenCalledWith('[log] A file call failed (operation=listCaseFiles, caseId=12, ok=false)');
    const [line] = sessionLogLines();
    expect(line).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2} WARN  \[screens\] A file call failed \(operation=listCaseFiles, caseId=12, ok=false\)$/);
  });

  it('scrubs string details and keeps each line on one line', () => {
    log.error('Saving failed\nagain', { error: 'Could not use "Z:\\Quartermaine\\a.pdf"', 'bad key!': 'x' });
    expect(sessionLogLines()[0]).toContain('Saving failed again (error=Could not use "[path on Z:]", badkey=x)');
  });

  it('never throws and returns at once, even when the console throws', () => {
    vi.mocked(console.error).mockImplementation(() => {
      throw new Error('console gone');
    });
    expect(log.error('x')).toBeUndefined();
    // Details that cannot be turned into text do not throw either.
    const hostile = { toString: () => { throw new Error('no'); } } as unknown as string;
    expect(() => log.info(hostile)).not.toThrow();
  });

  it('stops repeating the same line after 20 times in a session', () => {
    for (let i = 0; i < 50; i += 1) log.warn('Same thing');
    const lines = sessionLogLines();
    expect(lines).toHaveLength(21);
    expect(lines[20]).toContain('later repeats this session are not logged');
  });

  it(`keeps only the last ${MEMORY_LINES} lines`, () => {
    for (let i = 0; i < MEMORY_LINES + 30; i += 1) log.info(`Line ${i}`);
    const lines = sessionLogLines();
    expect(lines).toHaveLength(MEMORY_LINES);
    expect(lines[lines.length - 1]).toContain(`Line ${MEMORY_LINES + 29}`);
  });
});

describe('localStamp', () => {
  it('writes local time with its offset from UTC', () => {
    const at = new Date(2026, 10, 27, 9, 5, 7);
    const offset = -at.getTimezoneOffset();
    const sign = offset < 0 ? '-' : '+';
    const hh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
    const mm = String(Math.abs(offset) % 60).padStart(2, '0');
    expect(localStamp(at)).toBe(`2026-11-27 09:05:07 ${sign}${hh}:${mm}`);
  });
});
