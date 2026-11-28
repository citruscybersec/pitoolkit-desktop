// Reading a saved internet email (.eml, RFC 5322 with MIME parts) with postal-mime.

import PostalMime, { type Address, type Mailbox } from 'postal-mime';

import { dateToLocal, EmailReadError, htmlToText, type ParsedEmail } from './email';

/** Headers at least one of which every real email has. */
const EMAIL_HEADERS = new Set(['from', 'sender', 'to', 'subject', 'date', 'message-id', 'received', 'mime-version']);

/** A first line that is a header (`Name: value`), or the `From ` line of a mailbox file. */
const HEADER_LINE = /^(?:[!-9;-~]+:|From )/;

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'message/rfc822': '.eml',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'text/plain': '.txt',
  'text/html': '.html',
  'text/calendar': '.ics',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

function firstMailbox(addresses: Address | Address[] | undefined): Mailbox | null {
  for (const address of Array.isArray(addresses) ? addresses : addresses ? [addresses] : []) {
    if (address.address !== undefined) return address;
    if (address.group && address.group.length > 0) return address.group[0];
  }
  return null;
}

export async function parseEml(bytes: Uint8Array): Promise<ParsedEmail> {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1000)).replace(/^﻿/, '').replace(/^\s+/, '');
  if (!HEADER_LINE.test(start)) {
    throw new EmailReadError('This file does not look like an email. It may be damaged, or be another kind of file.');
  }

  let email;
  try {
    email = await PostalMime.parse(bytes, { maxPartCount: 2000, maxNestingDepth: 50 });
  } catch (error) {
    // The reader's own message ("Maximum header size of 2097152 bytes
    // exceeded") means nothing to the PI, so it is not shown.
    console.warn('The email reader refused a file:', error instanceof Error ? error.name : 'unknown error');
    throw new EmailReadError(
      'This email could not be read. It may be damaged, or larger than PIToolkit can read. Save it from your email program again and choose the new file.',
    );
  }
  if (!email.headers.some((header) => EMAIL_HEADERS.has(header.key))) {
    throw new EmailReadError('This file does not look like an email. It may be damaged, or be another kind of file.');
  }

  const from = firstMailbox(email.from) ?? firstMailbox(email.sender);
  const sentAt = email.date ? dateToLocal(new Date(email.date)) : null;

  return {
    subject: (email.subject ?? '').trim(),
    senderName: (from?.name ?? '').trim(),
    senderEmail: (from?.address ?? '').trim(),
    sentAt,
    bodyText: (email.text ?? (email.html ? htmlToText(email.html) : '')).trim(),
    attachments: email.attachments.map((attachment, n) => {
      const content =
        typeof attachment.content === 'string'
          ? new TextEncoder().encode(attachment.content)
          : attachment.content instanceof Uint8Array
            ? attachment.content
            : new Uint8Array(attachment.content);
      const name = attachment.filename?.trim() || `Attachment ${n + 1}${EXTENSIONS[attachment.mimeType] ?? ''}`;
      return {
        name,
        bytes: content,
        inline: attachment.related === true || (attachment.disposition === 'inline' && attachment.contentId !== undefined),
      };
    }),
    skippedAttachments: [],
  };
}
