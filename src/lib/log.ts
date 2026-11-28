// The app's log: what happened, for the owner helping the PI after something
// went wrong. Read the "Logging" rule in AGENTS.md before adding a log call.
//
// The log is read by someone other than the PI, from a support file the PI
// chose to send. It must never hold anything the PI typed or received: no
// case titles, names, notes, addresses, amounts, email text, file names or
// folder paths. Log what happened, with record ids and counts.
//
// In the installed app each line goes to the log file through the Tauri log
// plugin (see src-tauri/src/lib.rs). In preview and tests it goes to the
// console. Either way the last lines of this session are also kept in memory,
// so a support file can be made even when the log file cannot be read.
//
// Nothing here ever throws or makes the caller wait: a log call returns at
// once, and a plugin call that fails (a full disk, a call made before the
// plugin is ready) is dropped.

import { error as pluginError, info as pluginInfo, warn as pluginWarn } from '@tauri-apps/plugin-log';

import { insideApp } from './env';

export type LogLevel = 'info' | 'warn' | 'error';

/** Safe details: ids, counts, kinds, operation names. Strings are scrubbed as well, but pass only safe ones. */
export type LogDetails = Record<string, string | number | boolean | null | undefined>;

/** The most lines kept in memory for this session. */
export const MEMORY_LINES = 500;
/** A message longer than this is cut. */
const MAX_MESSAGE = 600;
/** The same line is logged at most this many times in one session, so a fault in a loop cannot fill the log. */
const MAX_REPEATS = 20;

const memory: string[] = [];
const repeats = new Map<string, number>();

const pad = (n: number, width = 2) => String(Math.trunc(Math.abs(n))).padStart(width, '0');

/** `2026-11-27 14:05:07 -05:00`: local time and its offset from UTC, as in the log file. */
export function localStamp(date: Date = new Date()): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ` +
    `${sign}${pad(offset / 60)}:${pad(offset % 60)}`
  );
}

// ---------------------------------------------------------------------------
// The scrubber. Every message that might carry text the app did not write
// itself goes through it before it is logged.

/** File types a case folder holds. A word ending in one of these is treated as a file name. */
const FILE_TYPES =
  // Every kind the app opens or saves (the lists in crates/casefiles), the
  // macro Office kinds it refuses, and a few more that turn up in case folders.
  // Not `js` or `key`: they end the names of the app's own code files and
  // database columns (`settings.key`), which a log is read for.
  'pdf|docx?|docm|dotx?|dotm|xlsx?|xlsm|xltx?|pptx?|pptm|ppsx?|potx?|csv|tsv|txt|text|log|md|rtf|odt|ods|odp|wpd|pages|numbers|' +
  'msg|eml|mbox|jpe?g|jfif|jpe|png|gif|bmp|tiff?|heic|heif|webp|avif|dng|cr2|cr3|nef|arw|orf|raf|rw2|svg|' +
  'mp4|mov|avi|wmv|mkv|m4v|mpe?g|3gp|3g2|webm|mts|m2ts|flv|asf|vob|mp3|m4a|wma|wav|aac|flac|ogg|oga|opus|amr|aiff?|' +
  'zip|7z|rar|db|sqlite|partial|bak|html?|xht|xhtml|mht|mhtml|xml|json|vcf|ics|kml|kmz|gpx|lnk|url|exe|bat|cmd|ps1|vbs';

/** A pattern that matches its letters in either case: `pdf` becomes `[pP][dD][fF]`. */
const anyCase = (pattern: string) => pattern.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);

/** Characters Windows never allows in a path: an unquoted path runs until one of these, or the end of the line. */
const PATH_RUN = '[^"<>|?*\\n\\r\\t\\u0001]*';

/** The drive or network share a path is on: `Z:`, `\\server\share`, or `null` when it has neither. */
export function locationOf(path: string): string | null {
  const text = path.trim();
  const drive = /^([A-Za-z]):(?:[\\/]|$)/.exec(text);
  if (drive) return `${drive[1].toUpperCase()}:`;
  const share = /^[\\/]{2}([^\\/\s"<>|?*]+)[\\/]+([^\\/\s"<>|?*]+)/.exec(text);
  if (share) return `\\\\${share[1]}\\${share[2]}`;
  return null;
}

/** The marker that stands in for a path: it keeps only the drive or share. */
function pathMarker(path: string): string {
  const where = locationOf(path);
  return where ? `[path on ${where}]` : '[path]';
}

/** The marker that stands in for quoted text. */
function quotedMarker(content: string): string {
  const text = content.trim();
  // Empty, a SQL placeholder left by sqlForLog, or a marker kept from an earlier scrub.
  if (text === '' || text === '?' || /^\u0001\d+\u0002$/.test(text)) return text;
  if (locationOf(text) || /^~?[\\/]/.test(text) || /[\\/]/.test(text)) return pathMarker(text);
  const type = new RegExp(`\\.(${FILE_TYPES})$`, 'i').exec(text);
  if (type) return `[file .${type[1].toLowerCase()}]`;
  return '[hidden]';
}

/**
 * Replaces anything in `text` that could be a name, a path or other text from
 * a record with a marker, and returns the rest. Used on every error message
 * before it is logged.
 *
 * - Quoted text (`"…"`, `“…”`, `‘…’`, `'…'`, `«…»`) becomes `[hidden]`, or a path or file marker.
 * - Paths become `[path on Z:]`, `[path on \\server\share]` or `[path]`. An
 *   unquoted path may contain spaces, so everything after its start, to the
 *   end of the line, is replaced.
 * - Words ending in a file type (`Smith report.pdf`) become `[file .pdf]`,
 *   together with the capitalised words just before them.
 * - Email addresses, links and long numbers (phone, account) become markers.
 *
 * It errs on the side of hiding too much. It cannot recognise a name written
 * without quotes in ordinary words ("Invoice for Jane Smith"), so the app's
 * own messages quote what they interpolate, and only messages from known
 * places are logged in full (see `describeError`).
 */
export function scrub(input: unknown): string {
  let text = typeof input === 'string' ? input : input === null || input === undefined ? '' : String(input);
  // \u0001 and \u0002 mark kept markers below; no other control character is useful in a log line.
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');

  const kept: string[] = [];
  const keep = (marker: string) => {
    kept.push(marker);
    return `\u0001${kept.length - 1}\u0002`;
  };

  // Markers from an earlier scrub are kept as they are, so scrubbing twice changes nothing.
  text = text.replace(
    /\[(?:path on (?:[A-Z]:|\\\\[^\\/\s"<>|?*\]]+\\[^\\/\s"<>|?*\]]+)|path|hidden|email|link|number|file \.[a-z0-9]+)\]/g,
    (marker) => keep(marker),
  );

  // Links and email addresses first, so their slashes and dots are not read as paths or file names.
  text = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>\u0001]*/gi, () => keep('[link]'));
  // Any letters, accented or not, so that "rodríguez@…" goes whole.
  text = text.replace(/[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu, () => keep('[email]'));

  // Double quotes, straight and curly, then any quote left open: everything after it.
  text = text.replace(/"([^"\n]*)"|“([^”\n]*)”|«([^»\n]*)»/g, (_m, a?: string, b?: string, c?: string) =>
    keep(`"${quotedMarker(a ?? b ?? c ?? '')}"`),
  );
  text = text.replace(/["“”«»][^\n]*/g, () => keep('[hidden]'));

  // Single quotes only where they open and close a quotation, so the
  // apostrophes in "PIToolkit's" and "can't" are left alone.
  text = text.replace(
    /(^|[\s(\[{:=,])(?:'([^'\n]*)'|‘([^’\n]*)’)(?=$|[\s)\]}.,;:!?])/g,
    (_m, before: string, a?: string, b?: string) => `${before}${keep(`'${quotedMarker(a ?? b ?? '')}'`)}`,
  );
  text = text.replace(/‘[^\n]*/g, () => keep('[hidden]'));

  // Network shares, drive paths, absolute and relative paths.
  text = text.replace(new RegExp(`[\\\\/]{2}[^\\\\/\\s"<>|?*\\u0001]+[\\\\/]${PATH_RUN}`, 'g'), (match) =>
    keep(pathMarker(match)),
  );
  text = text.replace(new RegExp(`\\b[A-Za-z]:[\\\\/]${PATH_RUN}`, 'g'), (match) => keep(pathMarker(match)));
  text = text.replace(
    new RegExp(`(^|[\\s(\\[=,:])(?:~|\\.{1,2})?\\/(?=[^\\s/])${PATH_RUN}`, 'g'),
    (_m, before: string) => `${before}${keep('[path]')}`,
  );
  // Anything else with a backslash in it is part of a path, with any capitalised words before it.
  text = text.replace(new RegExp(`(?:[A-Z0-9][^\\s\\\\"\\u0001]*\\s+)*[^\\s"\\\\\\u0001]*\\\\${PATH_RUN}`, 'g'), () =>
    keep('[path]'),
  );

  // File names: the word with the file type, and the capitalised words just before it.
  // Case-sensitive, so that only capitalised words are taken; the file type matches in either case.
  text = text.replace(
    new RegExp(`(?:[A-Z0-9][^\\s\\u0001]*\\s+)*[^\\s\\u0001]*[^\\s.\\u0001]\\.(${anyCase(FILE_TYPES)})\\b`, 'g'),
    (_m, type: string) => keep(`[file .${type.toLowerCase()}]`),
  );

  // Phone and account numbers: nine or more digits, with or without separators.
  text = text.replace(/(?<![\w\u0002.])\+?\d[\d ()-]{7,}\d(?![\w\u0001])/g, (match) =>
    (match.match(/\d/g)?.length ?? 0) >= 9 ? keep('[number]') : match,
  );

  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > MAX_MESSAGE) text = `${text.slice(0, MAX_MESSAGE)}…`;
  // A cut can split a kept marker's token; drop any half token.
  // Markers can hold other markers (a quoted path), so this runs until none is left.
  for (let pass = 0; pass < 4 && /\u0001\d+\u0002/.test(text); pass += 1) {
    text = text.replace(/\u0001(\d+)\u0002/g, (_m, i: string) => kept[Number(i)] ?? '');
  }
  text = text.replace(/[\u0001\u0002]\d*/g, '');
  return text;
}

// ---------------------------------------------------------------------------
// Describing errors.

/** The JavaScript engine's own error types. Their messages quote values from the program, which can be a record's text. */
const ENGINE_ERROR_NAMES = new Set(['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError']);

/** The marker for a message that is not logged. */
export const MESSAGE_WITHHELD = 'message withheld';

/**
 * Engine messages that are safe once their variable parts are removed: each
 * pattern matches the whole message, and only the fixed `text` is logged
 * (`$1` is filled only from a closed set: `undefined`, `null`, or digits).
 * The engine puts values from the program into these messages, unquoted or
 * with quotes that can themselves contain quotes ("(reading 'O'Brien')"), so
 * no scrubber can be trusted with them: anything not listed is withheld.
 */
const SAFE_ENGINE_MESSAGES: { pattern: RegExp; text: string }[] = [
  { pattern: /^Cannot read properties of (undefined|null) \(reading [\s\S]*\)$/, text: 'Cannot read properties of $1 (reading …)' },
  { pattern: /^Cannot set properties of (undefined|null) \(setting [\s\S]*\)$/, text: 'Cannot set properties of $1 (setting …)' },
  { pattern: /^Cannot destructure property [\s\S]+$/, text: 'Cannot destructure property …' },
  { pattern: /^Cannot use 'in' operator to search for [\s\S]+$/, text: "Cannot use 'in' operator to search for … in …" },
  { pattern: /^Cannot create property [\s\S]+ on [\s\S]+$/, text: 'Cannot create property … on …' },
  { pattern: /^Cannot assign to read only property [\s\S]+$/, text: 'Cannot assign to read only property …' },
  { pattern: /^Cannot convert [\s\S]+ to a BigInt$/, text: 'Cannot convert … to a BigInt' },
  { pattern: /^Cannot access [\s\S]+ before initialization$/, text: 'Cannot access … before initialization' },
  { pattern: /^Cannot convert undefined or null to object$/, text: 'Cannot convert undefined or null to object' },
  { pattern: /^Cannot convert a Symbol value to a string$/, text: 'Cannot convert a Symbol value to a string' },
  { pattern: /^[\s\S]+ is not a function$/, text: '… is not a function' },
  { pattern: /^[\s\S]+ is not a constructor$/, text: '… is not a constructor' },
  { pattern: /^[\s\S]+ is not defined$/, text: '… is not defined' },
  { pattern: /^[\s\S]+ is not iterable[\s\S]*$/, text: '… is not iterable' },
  { pattern: /^Unexpected token[\s\S]*$/, text: 'Unexpected token …' },
  { pattern: /^Unexpected end of JSON input$/, text: 'Unexpected end of JSON input' },
  { pattern: /^Invalid regular expression[\s\S]*$/, text: 'Invalid regular expression …' },
  { pattern: /^Converting circular structure to JSON[\s\S]*$/, text: 'Converting circular structure to JSON' },
  { pattern: /^Do not know how to serialize a BigInt$/, text: 'Do not know how to serialize a BigInt' },
  { pattern: /^Maximum call stack size exceeded$/, text: 'Maximum call stack size exceeded' },
  { pattern: /^Invalid time value$/, text: 'Invalid time value' },
  { pattern: /^Invalid array length$/, text: 'Invalid array length' },
  { pattern: /^Invalid string length$/, text: 'Invalid string length' },
  { pattern: /^Assignment to constant variable\.$/, text: 'Assignment to constant variable.' },
  { pattern: /^Reduce of empty array with no initial value$/, text: 'Reduce of empty array with no initial value' },
  { pattern: /^Failed to fetch[\s\S]*$/, text: 'Failed to fetch …' },
  { pattern: /^Importing a module script failed\.$/, text: 'Importing a module script failed.' },
  { pattern: /^ResizeObserver loop [\s\S]*$/, text: 'ResizeObserver loop …' },
  { pattern: /^Minified React error #(\d{1,4});[\s\S]*$/, text: 'Minified React error #$1' },
];

/** The safe, fixed form of an engine message, or `null` when it is not one of the known ones. */
export function safeEngineMessage(message: string): string | null {
  for (const { pattern, text } of SAFE_ENGINE_MESSAGES) {
    const match = pattern.exec(message);
    if (match) return text.replace('$1', match[1] ?? '');
  }
  return null;
}

/** An error's type name, as code names it. Anything else (a name set from data) is just `Error`. */
function nameOf(error: unknown): string {
  if (error instanceof Error) return /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(error.name) ? error.name : 'Error';
  if (typeof error === 'string') return 'Message';
  return error === null ? 'null' : typeof error;
}

function rawMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return '';
}

/**
 * An error, for the log: its type name, and the message only when it is one
 * of the engine's known messages, with the values taken out.
 * `TypeError: Cannot read properties of undefined (reading …)`, or
 * `TypeError (message withheld)`.
 */
function describeEngineOrWithhold(error: unknown): string {
  const name = nameOf(error);
  const safe = safeEngineMessage(rawMessage(error));
  return safe === null ? `${name} (${MESSAGE_WITHHELD})` : `${name}: ${safe}`;
}

/**
 * An error from the database or the file layer, scrubbed, for the log:
 * `DbError: UNIQUE constraint failed: invoices.number`. Their messages are
 * written by SQLite, the shell or the app, and quote any path or name. An
 * error from the JavaScript engine itself is described as
 * `describeUnknownError` does, since its message can hold values unquoted.
 */
export function describeError(error: unknown): string {
  if (ENGINE_ERROR_NAMES.has(nameOf(error))) return describeEngineOrWithhold(error);
  const message = scrub(rawMessage(error));
  return message === '' ? nameOf(error) : `${nameOf(error)}: ${message}`;
}

/**
 * An error from anywhere (a crash, an uncaught error), for the log: its type
 * name, and its message only when it is one of the engine's known messages
 * with the values taken out (see `SAFE_ENGINE_MESSAGES`). Any other message,
 * which a feature or library may have built from a record, is withheld.
 */
export function describeUnknownError(error: unknown): string {
  return describeEngineOrWithhold(error);
}

/** Hosts the app's own bundle is served from: the installed app, and the preview server. */
const APP_HOSTS = new Set(['tauri.localhost', 'localhost', '127.0.0.1']);

function fromAppBundle(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'tauri:'].includes(parsed.protocol)) return false;
  const own = typeof window !== 'undefined' && window.location?.host ? window.location.host : null;
  return APP_HOSTS.has(parsed.hostname) || (own !== null && parsed.host === own);
}

/**
 * The first few lines of a stack trace, as function names and the bundled
 * file's name, line and column, for frames in the app's own bundle only.
 * The error's message, which a stack starts with, is cut off before
 * anything is read, so no part of it can be taken for a frame.
 */
export function stackFrames(error: unknown, count = 4): string {
  let stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
  const message = rawMessage(error);
  if (message !== '') {
    const at = stack.indexOf(message);
    if (at !== -1) stack = stack.slice(at + message.length);
  }
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    // V8: "    at fn (url:1:2)" or "    at url:1:2". Firefox and WebKit: "fn@url:1:2".
    const match =
      /^\s*at\s+(?:(?:async\s+|new\s+)?([\w$.<>\[\]]+)\s+\()?(.*?):(\d+):(\d+)\)?\s*$/.exec(line) ??
      /^([\w$.<>]*)@(.*?):(\d+):(\d+)$/.exec(line.trim());
    if (!match || !fromAppBundle(match[2])) continue;
    const fn = (match[1] ?? '').replace(/[^\w$.<>]/g, '').slice(0, 60) || '(anonymous)';
    const file = (match[2].split(/[?#]/)[0].split(/[\\/]/).pop() ?? '').replace(/[^\w.-]/g, '');
    if (!/^[\w.-]+\.(?:m?js|tsx?|jsx)$/.test(file)) continue;
    frames.push(`${fn} ${file}:${match[3]}:${match[4]}`);
    if (frames.length === count) break;
  }
  return frames.join(' < ');
}

/** The current route, without its query and with any segment that is not a fixed word or an id replaced: `#/cases/12/files`. */
export function currentRoute(): string {
  if (typeof window === 'undefined') return '#/';
  const hash = window.location.hash.replace(/^#/, '').split('?')[0];
  const parts = hash
    .split('/')
    .filter((part) => part !== '')
    .map((part) => (/^\d+$/.test(part) || /^[a-z][a-z-]{0,39}$/.test(part) ? part : ':text'));
  return `#/${parts.join('/')}`;
}

// ---------------------------------------------------------------------------
// Writing.

function detailsText(details: LogDetails | undefined): string {
  if (!details) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(details)) {
    if (value === undefined) continue;
    const safeKey = key.replace(/[^\w-]/g, '').slice(0, 40);
    if (safeKey === '') continue;
    const shown = typeof value === 'string' ? scrub(value) : String(value);
    parts.push(`${safeKey}=${shown}`);
  }
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

function send(level: LogLevel, text: string): void {
  if (insideApp) {
    const write = level === 'error' ? pluginError : level === 'warn' ? pluginWarn : pluginInfo;
    // Not awaited. A rejection (no plugin yet, a full disk) is dropped.
    void Promise.resolve(write(text)).catch(() => {});
    return;
  }
  // eslint-disable-next-line no-console
  const write = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
  write(`[log] ${text}`);
}

function write(level: LogLevel, message: unknown, details?: LogDetails): void {
  try {
    let text = `${typeof message === 'string' ? message : String(message)}${detailsText(details)}`
      .replace(/[\r\n\t]+/g, ' ')
      .trim();
    if (text.length > MAX_MESSAGE) text = `${text.slice(0, MAX_MESSAGE)}…`;

    const seen = (repeats.get(text) ?? 0) + 1;
    repeats.set(text, seen);
    if (seen > MAX_REPEATS + 1) return;
    if (seen === MAX_REPEATS + 1) text = `${text} [repeated ${MAX_REPEATS} times; later repeats this session are not logged]`;

    memory.push(`${localStamp()} ${level.toUpperCase().padEnd(5)} [screens] ${text}`);
    if (memory.length > MEMORY_LINES) memory.splice(0, memory.length - MEMORY_LINES);
    send(level, text);
  } catch {
    // Logging must never be the reason something fails.
  }
}

/**
 * The log. Each call takes a short fixed message and optional safe details,
 * returns at once and never throws:
 *
 *   log.info('Invoice created', { invoiceId: 12, lines: 4 });
 *   log.warn('A file call failed', { operation: 'listCaseFiles', error: describeError(error) });
 */
export const log = {
  info: (message: string, details?: LogDetails): void => write('info', message, details),
  warn: (message: string, details?: LogDetails): void => write('warn', message, details),
  error: (message: string, details?: LogDetails): void => write('error', message, details),
};

/** This session's log lines, oldest first, as they would appear in the log file. */
export function sessionLogLines(): readonly string[] {
  return [...memory];
}

/** Empties this session's lines and repeat counts. For tests only. */
export function clearSessionLogForTests(): void {
  memory.length = 0;
  repeats.clear();
}
