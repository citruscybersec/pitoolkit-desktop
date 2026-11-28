// Reading a saved email back from the case folder, to show it on the Emails tab.

import { caseFilePath, readFile } from '../../lib/files';
import { errorMessage } from '../../lib/errors';

/** What the Emails tab shows of one saved email: never its HTML, only text. */
export interface EmailView {
  subject: string;
  senderName: string;
  senderEmail: string;
  sentAt: string | null;
  /** The message as plain text. */
  bodyText: string;
  /** The text was cut to `MAX_BODY_CHARS`; the rest is in the file. */
  bodyCut: boolean;
  /** The attachments, including pictures shown inside the message and any that could not be taken out. */
  attachments: { name: string; note?: string }[];
}

/**
 * Reads `fileName` from the case folder and returns what to show. Throws an
 * `Error` with a plain message when the file is missing, too large, or not
 * readable as an email. `read` is for tests.
 */
export async function readSavedEmail(folder: string, fileName: string, read = readFile): Promise<EmailView> {
  let bytes: Uint8Array;
  try {
    bytes = await read(caseFilePath(folder, fileName));
  } catch (error) {
    throw new Error(`The email could not be read from the case folder. ${errorMessage(error)}`);
  }
  // The email reader is loaded only when it is needed, as on the intake screen.
  const { EmailReadError, MAX_BODY_CHARS, parseEmail } = await import('./parse');
  try {
    const email = await parseEmail(bytes, fileName);
    return {
      subject: email.subject,
      senderName: email.senderName,
      senderEmail: email.senderEmail,
      sentAt: email.sentAt,
      bodyText: email.bodyText,
      bodyCut: Array.from(email.bodyText).length >= MAX_BODY_CHARS,
      attachments: [
        ...email.attachments.map((attachment) => (attachment.inline ? { name: attachment.name, note: 'shown in the message' } : { name: attachment.name })),
        ...email.skippedAttachments.map((skipped) => ({ name: skipped.name, note: 'could not be read' })),
      ],
    };
  } catch (error) {
    if (error instanceof EmailReadError) throw new Error(error.message);
    throw error;
  }
}
