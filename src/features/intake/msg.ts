// Reading an Outlook .msg file ([MS-OXMSG]): the message's properties are
// streams inside a compound file. A text property is a stream named
// `__substg1.0_<id><type>` (type 001F for UTF-16LE text, 001E for 8-bit
// text, 0102 for bytes); fixed-size values such as the sent time sit in the
// `__properties_version1.0` stream.

import { CompoundFile, type CompoundEntry } from './cfb';
import { EmailReadError, filetimeToLocal, htmlToText, type ParsedEmail, type SkippedAttachment } from './email';

const PROPERTIES = '__properties_version1.0';
const ATTACHMENT_PREFIX = '__attach_version1.0_#';
/** Attachments read from one message, at most. The rest are listed as skipped. */
const MAX_ATTACHMENTS = 500;

const PR_SUBJECT = 0x0037;
const PR_CLIENT_SUBMIT_TIME = 0x0039;
const PR_SENT_REPRESENTING_NAME = 0x0042;
const PR_SENT_REPRESENTING_EMAIL = 0x0065;
const PR_TRANSPORT_HEADERS = 0x007d;
const PR_SENDER_NAME = 0x0c1a;
const PR_SENDER_ADDRTYPE = 0x0c1e;
const PR_SENDER_EMAIL = 0x0c1f;
const PR_NORMALIZED_SUBJECT = 0x0e1d;
const PR_MESSAGE_DELIVERY_TIME = 0x0e06;
const PR_BODY = 0x1000;
const PR_HTML = 0x1013;
const PR_DISPLAY_NAME = 0x3001;
const PR_ATTACH_DATA = 0x3701;
const PR_ATTACH_FILENAME = 0x3704;
const PR_ATTACH_METHOD = 0x3705;
const PR_ATTACH_LONG_FILENAME = 0x3707;
const PR_INTERNET_CPID = 0x3fde;
const PR_MESSAGE_CODEPAGE = 0x3ffd;
const PR_SENDER_SMTP = 0x5d01;
const PR_SENT_REPRESENTING_SMTP = 0x5d02;
const PR_ATTACHMENT_HIDDEN = 0x7ffe;

const ATTACH_EMBEDDED_MESSAGE = 5;

const PT_LONG = 0x0003;
const PT_BOOLEAN = 0x000b;
const PT_SYSTIME = 0x0040;

interface FixedProperty {
  type: number;
  value: DataView;
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

/** Windows code page numbers the decoder may meet in 8-bit text, as TextDecoder labels. */
function codePageLabel(codePage: number | null): string {
  if (codePage === null) return 'windows-1252';
  if (codePage >= 1250 && codePage <= 1258) return `windows-${codePage}`;
  const known: Record<number, string> = {
    65001: 'utf-8',
    20127: 'us-ascii',
    28591: 'iso-8859-1',
    28592: 'iso-8859-2',
    28605: 'iso-8859-15',
    932: 'shift_jis',
    936: 'gbk',
    949: 'euc-kr',
    950: 'big5',
    874: 'windows-874',
    866: 'ibm866',
  };
  return known[codePage] ?? 'windows-1252';
}

class Message {
  private readonly fixed: Map<number, FixedProperty>;
  private readonly streams: Map<string, CompoundEntry>;
  private decoder8: TextDecoder | null = null;

  constructor(
    private readonly file: CompoundFile,
    readonly storage: CompoundEntry,
    headerSize: number,
    private readonly codePage: () => number | null,
  ) {
    this.streams = new Map(file.children(storage).map((entry) => [entry.name.toUpperCase(), entry]));
    this.fixed = new Map();
    const props = this.streams.get(PROPERTIES.toUpperCase());
    if (props && props.kind === 'stream') {
      const bytes = file.read(props);
      for (let at = headerSize; at + 16 <= bytes.byteLength; at += 16) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + at, 16);
        const type = view.getUint16(0, true);
        const id = view.getUint16(2, true);
        this.fixed.set(id, { type, value: new DataView(bytes.buffer, bytes.byteOffset + at + 8, 8) });
      }
    }
  }

  entry(name: string): CompoundEntry | null {
    return this.streams.get(name.toUpperCase()) ?? null;
  }

  string(id: number): string {
    const unicode = this.entry(`__substg1.0_${hex4(id)}001F`);
    if (unicode?.kind === 'stream') return clean(new TextDecoder('utf-16le').decode(this.file.read(unicode)));
    const eightBit = this.entry(`__substg1.0_${hex4(id)}001E`);
    if (eightBit?.kind === 'stream') {
      this.decoder8 ??= decoderFor(this.codePage());
      return clean(this.decoder8.decode(this.file.read(eightBit)));
    }
    return '';
  }

  binary(id: number): Uint8Array | null {
    const entry = this.entry(`__substg1.0_${hex4(id)}0102`);
    return entry?.kind === 'stream' ? this.file.read(entry) : null;
  }

  long(id: number): number | null {
    const prop = this.fixed.get(id);
    return prop && prop.type === PT_LONG ? prop.value.getInt32(0, true) : null;
  }

  bool(id: number): boolean {
    const prop = this.fixed.get(id);
    return prop !== undefined && prop.type === PT_BOOLEAN && prop.value.getUint8(0) !== 0;
  }

  time(id: number): string | null {
    const prop = this.fixed.get(id);
    if (!prop || prop.type !== PT_SYSTIME) return null;
    return filetimeToLocal(prop.value.getBigUint64(0, true));
  }
}

function decoderFor(codePage: number | null): TextDecoder {
  try {
    return new TextDecoder(codePageLabel(codePage));
  } catch {
    return new TextDecoder('windows-1252');
  }
}

/**
 * Drops the terminating null Outlook sometimes leaves on text. A loop, not
 * `/\u0000+$/`, which takes time growing with the square of a long run of
 * nulls that is not at the end.
 */
function clean(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0) end -= 1;
  return text.slice(0, end).trim();
}

/** How much of the transport headers is searched for the From line, and how long a From line is read. */
const MAX_HEADER_CHARS = 256 * 1024;
const MAX_FROM_CHARS = 2000;

/** The first address in an RFC 5322 `From:` header line from the transport headers. */
function fromHeader(headers: string): { name: string; email: string } {
  // Both limits keep the address patterns below quick on a hostile header.
  const match = /^From:[ \t]*((?:.*)(?:\r?\n[ \t].*)*)/im.exec(headers.slice(0, MAX_HEADER_CHARS));
  if (!match) return { name: '', email: '' };
  const value = match[1].slice(0, MAX_FROM_CHARS).replace(/\r?\n[ \t]+/g, ' ').trim();
  const angle = /^(.*?)<([^<>\s]+@[^<>\s]+)>/.exec(value);
  if (angle) return { name: angle[1].trim().replace(/^"(.*)"$/, '$1').trim(), email: angle[2] };
  const bare = /([^\s<>"]+@[^\s<>"]+)/.exec(value);
  return { name: '', email: bare ? bare[1] : '' };
}

const looksLikeSmtp = (value: string) => /^[^\s@/]+@[^\s@]+$/.test(value);

const DAMAGED =
  'This Outlook message could not be read: the file is damaged or incomplete. Drag it from Outlook again, or in Outlook use File › Save As and choose the saved file.';

/** Reads an Outlook message. Throws `EmailReadError` with a plain message if it cannot. */
export function parseMsg(bytes: Uint8Array): ParsedEmail {
  try {
    return readMessage(new CompoundFile(bytes), bytes.byteLength);
  } catch (error) {
    if (error instanceof EmailReadError) throw error;
    // The detail is for whoever looks into it; the PI gets the plain message.
    console.warn('Reading an Outlook message failed:', error);
    throw new EmailReadError(DAMAGED);
  }
}

function readMessage(file: CompoundFile, fileSize: number): ParsedEmail {
  let message: Message | null = null;
  const codePage = () => message!.long(PR_MESSAGE_CODEPAGE) ?? message!.long(PR_INTERNET_CPID);
  message = new Message(file, file.root, 32, codePage);
  const m = message;

  if (!m.entry(PROPERTIES) && !m.entry('__substg1.0_001A001F') && !m.entry('__substg1.0_001A001E')) {
    // A compound file, but not a mail message: a Word 97 document, for example.
    throw new EmailReadError('This file is not an Outlook email. Drag the email itself from Outlook.');
  }

  const subject = m.string(PR_SUBJECT) || m.string(PR_NORMALIZED_SUBJECT);
  const headers = m.string(PR_TRANSPORT_HEADERS);
  const fromHeaders = headers ? fromHeader(headers) : { name: '', email: '' };

  const senderName = m.string(PR_SENDER_NAME) || m.string(PR_SENT_REPRESENTING_NAME) || fromHeaders.name;
  const addressType = m.string(PR_SENDER_ADDRTYPE).toUpperCase();
  const senderAddress = m.string(PR_SENDER_EMAIL);
  const candidates = [
    addressType === 'SMTP' || addressType === '' ? senderAddress : '',
    m.string(PR_SENDER_SMTP),
    m.string(PR_SENT_REPRESENTING_SMTP),
    m.string(PR_SENT_REPRESENTING_EMAIL),
    fromHeaders.email,
  ];
  const senderEmail = candidates.find(looksLikeSmtp) ?? '';

  const sentAt = m.time(PR_CLIENT_SUBMIT_TIME) ?? m.time(PR_MESSAGE_DELIVERY_TIME);

  let bodyText = m.string(PR_BODY);
  if (bodyText === '') {
    const html = m.binary(PR_HTML);
    const htmlText = html ? decoderFor(codePage()).decode(html) : m.string(PR_HTML);
    bodyText = htmlText ? htmlToText(htmlText) : '';
  }

  const attachments: ParsedEmail['attachments'] = [];
  const skipped: SkippedAttachment[] = [];
  const storages = file.children(file.root).filter((e) => e.kind === 'storage' && e.name.startsWith(ATTACHMENT_PREFIX));
  // A sound message cannot hold more attachment bytes than the file itself.
  let byteRoom = fileSize;
  storages.slice(0, MAX_ATTACHMENTS).forEach((storage, n) => {
    const attachment = new Message(file, storage, 8, codePage);
    const name =
      attachment.string(PR_ATTACH_LONG_FILENAME) ||
      attachment.string(PR_ATTACH_FILENAME) ||
      attachment.string(PR_DISPLAY_NAME) ||
      `Attachment ${n + 1}`;
    const method = attachment.long(PR_ATTACH_METHOD);
    if (method === ATTACH_EMBEDDED_MESSAGE || attachment.entry(`__substg1.0_${hex4(PR_ATTACH_DATA)}000D`)) {
      skipped.push({ name, reason: 'An email attached to this email. It stays inside the saved email; open it in Outlook.' });
      return;
    }
    const dataEntry = attachment.entry(`__substg1.0_${hex4(PR_ATTACH_DATA)}0102`);
    if (dataEntry?.kind !== 'stream') {
      skipped.push({ name, reason: 'Outlook keeps this attachment as a link, not a file, so there is nothing to save.' });
      return;
    }
    if (dataEntry.size > byteRoom) {
      skipped.push({ name, reason: 'This attachment could not be read because the email file is damaged. Open the email in Outlook to save it.' });
      return;
    }
    byteRoom -= dataEntry.size;
    attachments.push({ name, bytes: file.read(dataEntry), inline: attachment.bool(PR_ATTACHMENT_HIDDEN) });
  });
  const notRead = storages.length - MAX_ATTACHMENTS;
  if (notRead > 0) {
    // One line for the lot: a hostile file could list a million.
    skipped.push({
      name: `${notRead} more attachment${notRead === 1 ? '' : 's'}`,
      reason: 'This email has too many attachments to read them all. Open the email in Outlook to save the rest.',
    });
  }

  return { subject, senderName, senderEmail, sentAt, bodyText, attachments, skippedAttachments: skipped };
}
