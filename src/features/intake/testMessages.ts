// Builds small synthetic emails for tests: Outlook .msg files written with
// the `cfb` package (a dev dependency), laid out the way Outlook lays out a
// real message, and .eml text. Imported only by tests.

import * as CFB from 'cfb';

export interface TestAttachment {
  name: string;
  bytes: Uint8Array;
  hidden?: boolean;
  /** 5 makes it an attached email (an embedded message), which has no data stream. */
  method?: number;
}

export interface TestMessage {
  subject?: string;
  /** Written as 8-bit text (type 001E) in this code page instead of UTF-16. */
  subject8bit?: { bytes: Uint8Array; codePage: number };
  senderName?: string;
  senderEmail?: string;
  /** Default `SMTP`. `EX` makes `senderEmail` an Exchange address, with `senderSmtp` the real one. */
  senderAddressType?: string;
  senderSmtp?: string;
  transportHeaders?: string;
  /** UTC. */
  sentUtc?: Date;
  body?: string;
  /** An HTML body, written as bytes (type 0102) the way Outlook writes it. */
  html?: string;
  attachments?: TestAttachment[];
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

const utf16 = (text: string) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
};

function fileTime(date: Date): bigint {
  return (BigInt(date.getTime()) + 11_644_473_600_000n) * 10_000n;
}

interface Fixed {
  id: number;
  type: number;
  value: (view: DataView) => void;
}

function propertiesStream(headerSize: number, fixed: Fixed[], counts?: { recipients: number; attachments: number }): Uint8Array {
  const bytes = new Uint8Array(headerSize + fixed.length * 16);
  const view = new DataView(bytes.buffer);
  if (counts && headerSize >= 24) {
    view.setUint32(8, counts.recipients, true);
    view.setUint32(12, counts.attachments, true);
    view.setUint32(16, counts.recipients, true);
    view.setUint32(20, counts.attachments, true);
  }
  fixed.forEach((prop, n) => {
    const at = headerSize + n * 16;
    view.setUint16(at, prop.type, true);
    view.setUint16(at + 2, prop.id, true);
    view.setUint32(at + 4, 6, true); // readable and writable
    prop.value(new DataView(bytes.buffer, at + 8, 8));
  });
  return bytes;
}

/** An Outlook .msg file as bytes. */
export function buildMsg(message: TestMessage): Uint8Array {
  const cfb = CFB.utils.cfb_new();
  const add = (path: string, bytes: Uint8Array) => CFB.utils.cfb_add(cfb, path, bytes);
  const text = (folder: string, id: number, value: string) => add(`${folder}/__substg1.0_${hex4(id)}001F`, utf16(value));

  const fixed: Fixed[] = [];
  add('/__substg1.0_001A001F', utf16('IPM.Note'));
  if (message.subject !== undefined) text('', 0x0037, message.subject);
  if (message.subject8bit) {
    add('/__substg1.0_0037001E', message.subject8bit.bytes);
    const codePage = message.subject8bit.codePage;
    fixed.push({ id: 0x3ffd, type: 0x0003, value: (v) => v.setInt32(0, codePage, true) });
  }
  if (message.senderName !== undefined) text('', 0x0c1a, message.senderName);
  if (message.senderEmail !== undefined) {
    text('', 0x0c1f, message.senderEmail);
    text('', 0x0c1e, message.senderAddressType ?? 'SMTP');
  }
  if (message.senderSmtp !== undefined) text('', 0x5d01, message.senderSmtp);
  if (message.transportHeaders !== undefined) text('', 0x007d, message.transportHeaders);
  if (message.body !== undefined) text('', 0x1000, message.body);
  if (message.html !== undefined) add('/__substg1.0_10130102', new TextEncoder().encode(message.html));
  if (message.sentUtc) {
    const ticks = fileTime(message.sentUtc);
    fixed.push({ id: 0x0039, type: 0x0040, value: (v) => v.setBigUint64(0, ticks, true) });
  }

  const attachments = message.attachments ?? [];
  attachments.forEach((attachment, n) => {
    const folder = `/__attach_version1.0_#${n.toString(16).toUpperCase().padStart(8, '0')}`;
    text(folder, 0x3707, attachment.name);
    text(folder, 0x3001, attachment.name);
    const method = attachment.method ?? 1;
    const attachFixed: Fixed[] = [{ id: 0x3705, type: 0x0003, value: (v) => v.setInt32(0, method, true) }];
    if (attachment.hidden) attachFixed.push({ id: 0x7ffe, type: 0x000b, value: (v) => v.setUint8(0, 1) });
    if (method === 5) {
      add(`${folder}/__substg1.0_3701000D/__substg1.0_0037001F`, utf16('Attached email'));
    } else {
      add(`${folder}/__substg1.0_37010102`, attachment.bytes);
    }
    add(`${folder}/__properties_version1.0`, propertiesStream(8, attachFixed));
  });

  add('/__properties_version1.0', propertiesStream(32, fixed, { recipients: 0, attachments: attachments.length }));
  const written = CFB.write(cfb, { type: 'array', fileType: 'cfb' }) as ArrayLike<number>;
  return Uint8Array.from(written);
}

/** Text as bytes. */
export const ascii = (text: string) => new TextEncoder().encode(text.replace(/\r?\n/g, '\r\n'));
