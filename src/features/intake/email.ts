// What reading an email produces, and helpers shared by the .msg and .eml readers.

import { nowLocalIso } from '../../lib/format';

export interface EmailAttachment {
  /** A name that is safe to save under and unique within this email. */
  name: string;
  bytes: Uint8Array;
  /** Shown inside the email body (a pasted picture or a signature logo). */
  inline?: boolean;
}

/** An attachment that was listed in the email but could not be taken out as a file. */
export interface SkippedAttachment {
  name: string;
  /** Why, in plain words. */
  reason: string;
}

export interface ParsedEmail {
  subject: string;
  senderName: string;
  senderEmail: string;
  /** Local wall-clock `YYYY-MM-DDTHH:MM`, or `null` if the email does not say. */
  sentAt: string | null;
  bodyText: string;
  attachments: EmailAttachment[];
  skippedAttachments: SkippedAttachment[];
}

/** An email that could not be read. The message is plain and says what to do. */
export class EmailReadError extends Error {
  constructor(message: string) {
    super(message.replace(/\s+/g, ' ').trim());
    this.name = 'EmailReadError';
  }
}

/** FILETIME: 100-nanosecond steps since 1 January 1601, UTC. */
const FILETIME_UNIX_OFFSET_MS = 11_644_473_600_000;

/** A UTC FILETIME as local wall-clock time, or `null` for zero or an implausible value. */
export function filetimeToLocal(ticks: bigint): string | null {
  if (ticks <= 0n) return null;
  const ms = Number(ticks / 10_000n) - FILETIME_UNIX_OFFSET_MS;
  return dateToLocal(new Date(ms));
}

/** A moment as local wall-clock `YYYY-MM-DDTHH:MM`, or `null` if it is not a plausible email date. */
export function dateToLocal(date: Date): string | null {
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  const year = date.getFullYear();
  if (year < 1980 || year > 2200) return null;
  return nowLocalIso(date);
}

/**
 * How much HTML is turned into text. Only a short preview is ever shown, and
 * this keeps the work small for a huge or hostile body.
 */
export const MAX_HTML_CHARS = 1_000_000;

/** Elements whose content is not text the reader sees. */
const SKIPPED_ELEMENTS = new Set(['script', 'style', 'head']);
/** Closing tags that end a line. */
const LINE_ENDS = new Set(['p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const TAG_NAME = /^(\/?)([a-z][a-z0-9]*)/i;

/**
 * Plain text from HTML, for a short preview only.
 *
 * One pass over the text, using `indexOf` rather than patterns, so the time
 * it takes grows only in step with the length of the HTML, whatever it holds.
 */
export function htmlToText(html: string): string {
  const input = html.length > MAX_HTML_CHARS ? html.slice(0, MAX_HTML_CHARS) : html;
  const parts: string[] = [];

  // Where the next `</name>` closing tag ends, for each skipped element, so a
  // file with many opening tags and no closing one is still searched once.
  const closeFound = new Map<string, { from: number; end: number }>();
  const closingTagEnd = (name: string, from: number): number => {
    const known = closeFound.get(name);
    if (known && known.from <= from && (known.end === -1 || from <= known.end)) return known.end;
    let at = from;
    let end = -1;
    for (;;) {
      const start = input.indexOf('</', at);
      if (start === -1) break;
      let k = start + 2 + name.length;
      if (input.slice(start + 2, k).toLowerCase() === name) {
        while (k < input.length && /\s/.test(input[k])) k += 1;
        if (input[k] === '>') {
          end = k + 1;
          break;
        }
      }
      at = start + 1;
    }
    closeFound.set(name, { from, end });
    return end;
  };

  let i = 0;
  while (i < input.length) {
    const open = input.indexOf('<', i);
    if (open === -1) {
      parts.push(input.slice(i));
      break;
    }
    parts.push(input.slice(i, open));
    const close = input.indexOf('>', open + 1);
    if (close === -1) {
      // Not a tag: the rest is text.
      parts.push(input.slice(open));
      break;
    }
    const name = TAG_NAME.exec(input.slice(open + 1, Math.min(close, open + 40)));
    const closing = name?.[1] === '/';
    const tag = name?.[2].toLowerCase() ?? '';
    i = close + 1;
    if (!closing && SKIPPED_ELEMENTS.has(tag)) {
      const end = closingTagEnd(tag, i);
      if (end !== -1) i = end;
      parts.push(' ');
    } else if ((!closing && tag === 'br') || (closing && LINE_ENDS.has(tag))) {
      parts.push('\n');
    } else {
      parts.push(' ');
    }
  }

  const text = parts
    .join('')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ');
  // Trims each line and drops blank ones: what `/\s*\n\s*/` did, without its slow backtracking.
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
}

const MAX_NAME_CHARS = 150;
/** Longer names are cut before cleaning, keeping the end, where the extension is. */
const MAX_RAW_NAME_CHARS = 1000;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Invisible characters that change how a name is shown without being seen:
 * the direction controls (U+202E makes "Invoice\u202Efdp.exe" show as
 * "Invoiceexe.pdf"), zero-width characters and other format characters.
 * Letters, accents and emoji are kept, and so are the joiners U+200C and
 * U+200D, which joined emoji and several scripts need. Mirrors `sanitize_file_name` in
 * crates/casefiles.
 */
const INVISIBLE_FORMAT_CHARS =
  /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g;

/**
 * Makes an attachment's name safe to save on Windows: no folder parts, no
 * characters Windows refuses, no invisible characters that disguise it, not
 * a reserved device name, not over-long, never empty.
 */
export function safeFileName(raw: string, fallback: string): string {
  // Only the last part of anything that looks like a path.
  let name = raw.split(/[\\/]/).pop() ?? '';
  if (name.length > MAX_RAW_NAME_CHARS) name = name.slice(-MAX_RAW_NAME_CHARS).replace(/^[\udc00-\udfff]/, '');
  name = name
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(INVISIBLE_FORMAT_CHARS, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  // Windows drops trailing dots and spaces. A loop, since `/[. ]+$/` is slow on a long run of them.
  let end = name.length;
  while (end > 0 && (name[end - 1] === '.' || name[end - 1] === ' ')) end -= 1;
  name = name.slice(0, end);
  // A name of only dots ("..") is no name.
  if (/^\.*$/.test(name)) name = '';
  if (name === '') name = fallback;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 && name.length - dot <= 20 ? name.slice(dot) : '';
  const base = ext ? stem : name;
  const safeStem = RESERVED.test(base.trim()) ? `_${base}` : base;
  const room = MAX_NAME_CHARS - ext.length;
  return `${Array.from(safeStem).slice(0, room).join('').trim()}${ext}`;
}

/** Makes every name safe and unique (ignoring case) within the list, adding " (2)", " (3)" … */
export function uniqueSafeNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((raw, n) => {
    const safe = safeFileName(raw, `Attachment ${n + 1}`);
    let candidate = safe;
    const dot = safe.lastIndexOf('.');
    const stem = dot > 0 ? safe.slice(0, dot) : safe;
    const ext = dot > 0 ? safe.slice(dot) : '';
    for (let k = 2; taken.has(candidate.toLowerCase()); k += 1) candidate = `${stem} (${k})${ext}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}
