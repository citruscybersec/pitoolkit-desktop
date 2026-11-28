// Reading an email file dropped into the app: an Outlook message (.msg) or a
// saved internet email (.eml). Runs in the browser engine with no Node APIs.
//
// The format is decided by the content, not the name, because a file may be
// misnamed: a compound file is read as Outlook's format, anything else as
// internet mail. Only `.msg` and `.eml` names are accepted at all.

import { isCompoundFile } from './cfb';
import { EmailReadError, uniqueSafeNames, type ParsedEmail } from './email';
import { parseEml } from './eml';
import { parseMsg } from './msg';

export { EmailReadError, type EmailAttachment, type ParsedEmail, type SkippedAttachment } from './email';

/** The largest email file the app reads, in bytes. Exchange Online's own limit is 150 MB. */
export const MAX_EMAIL_BYTES = 150 * 1024 * 1024;

const MAX_SUBJECT_CHARS = 500;
const MAX_NAME_CHARS = 200;
const MAX_EMAIL_CHARS = 320;
/** The most of an email's text that is kept, in characters. */
export const MAX_BODY_CHARS = 20_000;

/** True when the file name ends in `.msg` or `.eml`, ignoring case. */
export function isEmailFileName(fileName: string): boolean {
  return /\.(msg|eml)$/i.test(fileName.trim());
}

/**
 * The first `max` characters. Cut to `2 * max` code units first (no
 * character takes more than two), so a huge text is never split into an
 * array of every character.
 */
const clip = (text: string, max: number) => Array.from(text.slice(0, 2 * max)).slice(0, max).join('');

/**
 * What is wrong with an email file before it is read (its name or size), in
 * plain words, or `null`. Lets a screen refuse a huge file without loading it.
 */
export function emailFileProblem(fileName: string, size: number): string | null {
  if (!isEmailFileName(fileName)) {
    return `"${fileName}" is not an email file. Drag the email itself from Outlook (it arrives as a .msg file), or choose a saved .msg or .eml file.`;
  }
  if (size === 0) {
    return `"${fileName}" arrived empty (0 bytes). Drag it from Outlook again, or in Outlook use File › Save As and choose the saved file.`;
  }
  if (size > MAX_EMAIL_BYTES) {
    return `"${fileName}" is too large to read here (over 150 MB). Start the case with "New case" instead, then save the email into the case folder from Outlook.`;
  }
  return null;
}

/**
 * Reads an email file. Throws `EmailReadError` with a plain message if the
 * file is not an email or cannot be read; never anything else.
 */
export async function parseEmail(bytes: Uint8Array, fileName: string): Promise<ParsedEmail> {
  const problem = emailFileProblem(fileName, bytes.byteLength);
  if (problem !== null) throw new EmailReadError(problem);

  let parsed: ParsedEmail;
  try {
    parsed = isCompoundFile(bytes) ? parseMsg(bytes) : await parseEml(bytes);
  } catch (error) {
    if (error instanceof EmailReadError) throw error;
    // Anything unexpected from a reader still reaches the PI as a plain message.
    console.error('Reading an email failed:', error);
    throw new EmailReadError(`"${fileName}" could not be read. It may be damaged. Save it from Outlook again and choose the saved file.`);
  }

  const names = uniqueSafeNames(parsed.attachments.map((attachment) => attachment.name));
  const sender = parsed.senderEmail.trim();
  return {
    subject: clip(parsed.subject.replace(/\s+/g, ' ').trim(), MAX_SUBJECT_CHARS),
    senderName: clip(parsed.senderName.replace(/\s+/g, ' ').trim(), MAX_NAME_CHARS),
    senderEmail: sender.length <= MAX_EMAIL_CHARS && /^[^\s@]+@[^\s@]+$/.test(sender) ? sender : '',
    sentAt: parsed.sentAt,
    bodyText: clip(parsed.bodyText, MAX_BODY_CHARS),
    attachments: parsed.attachments.map((attachment, n) => ({ ...attachment, name: names[n] })),
    skippedAttachments: parsed.skippedAttachments,
  };
}
