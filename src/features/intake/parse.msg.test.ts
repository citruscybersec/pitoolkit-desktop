import { describe, expect, it } from 'vitest';

import { CompoundFile, CompoundFileError } from './cfb';
import { EmailReadError, parseEmail } from './parse';
import { buildMsg } from './testMessages';

// Sent times are stored in UTC and must come back as local wall-clock time,
// so these tests run in a zone that is not UTC.
process.env.TZ = 'America/Los_Angeles';

const pdf = new TextEncoder().encode('%PDF-1.4\n% a small test document\n');

describe('parseEmail with an Outlook .msg file', () => {
  it('reads the subject, sender, sent time (as local time), body and an attachment', async () => {
    const bytes = buildMsg({
      subject: 'RE: Subpoena — Café Núñez v. Ørsted',
      senderName: 'Dana Whitfield',
      senderEmail: 'DWhitfield@MarlowPierce.example',
      sentUtc: new Date(Date.UTC(2026, 10, 20, 17, 30, 45)),
      body: 'Please serve the attached subpoena.\r\nThanks',
      attachments: [{ name: 'Subpoena.pdf', bytes: pdf }],
    });

    const email = await parseEmail(bytes, 'RE_ Subpoena _ Café.msg');

    expect(email.subject).toBe('RE: Subpoena — Café Núñez v. Ørsted');
    expect(email.senderName).toBe('Dana Whitfield');
    expect(email.senderEmail).toBe('DWhitfield@MarlowPierce.example');
    // 17:30 UTC on 20 November is 09:30 in Los Angeles (PST, UTC-8).
    expect(email.sentAt).toBe('2026-11-20T09:30');
    expect(email.bodyText).toBe('Please serve the attached subpoena.\r\nThanks');
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0].name).toBe('Subpoena.pdf');
    expect(Array.from(email.attachments[0].bytes)).toEqual(Array.from(pdf));
    expect(email.skippedAttachments).toEqual([]);
  });

  it('reads a summer time correctly too (daylight saving)', async () => {
    const email = await parseEmail(buildMsg({ subject: 'x', sentUtc: new Date(Date.UTC(2026, 6, 1, 3, 5)) }), 'a.msg');
    // 03:05 UTC on 1 July is 20:05 on 30 June in Los Angeles (PDT, UTC-7).
    expect(email.sentAt).toBe('2026-06-30T20:05');
  });

  it('reads an attachment larger than the small-stream cutoff, byte for byte', async () => {
    const big = new Uint8Array(300_000);
    for (let i = 0; i < big.length; i += 1) big[i] = (i * 31 + 7) & 0xff;
    const email = await parseEmail(buildMsg({ subject: 'Big', attachments: [{ name: 'Photos.zip', bytes: big }] }), 'big.msg');
    expect(email.attachments[0].bytes.byteLength).toBe(300_000);
    expect(email.attachments[0].bytes.every((b, i) => b === ((i * 31 + 7) & 0xff))).toBe(true);
  });

  it('uses the SMTP address when the sender is an Exchange address', async () => {
    const email = await parseEmail(
      buildMsg({
        subject: 'Hello',
        senderName: 'Dana Whitfield',
        senderEmail: '/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=DANA',
        senderAddressType: 'EX',
        senderSmtp: 'dana@firm.example',
      }),
      'x.msg',
    );
    expect(email.senderEmail).toBe('dana@firm.example');
  });

  it('falls back to the From header when the sender properties are missing', async () => {
    const email = await parseEmail(
      buildMsg({
        subject: 'Hello',
        transportHeaders: 'Received: from x\r\nFrom: "Whitfield, Dana"\r\n <dana@firm.example>\r\nSubject: Hello\r\n',
      }),
      'x.msg',
    );
    expect(email.senderName).toBe('Whitfield, Dana');
    expect(email.senderEmail).toBe('dana@firm.example');
  });

  it('decodes 8-bit text in the message code page', async () => {
    // "Résumé" in Windows-1252.
    const email = await parseEmail(
      buildMsg({ subject8bit: { bytes: Uint8Array.from([0x52, 0xe9, 0x73, 0x75, 0x6d, 0xe9, 0x00]), codePage: 1252 } }),
      'x.msg',
    );
    expect(email.subject).toBe('Résumé');
  });

  it('gives empty fields, not an error, for a message with no subject, sender or date', async () => {
    const email = await parseEmail(buildMsg({}), 'Untitled.msg');
    expect(email).toMatchObject({ subject: '', senderName: '', senderEmail: '', sentAt: null, bodyText: '', attachments: [] });
  });

  it('makes attachment names safe and unique', async () => {
    const email = await parseEmail(
      buildMsg({
        subject: 'Files',
        attachments: [
          { name: '..\\..\\Windows\\evil.exe', bytes: pdf },
          { name: 'Complaint.pdf', bytes: pdf },
          { name: 'complaint.PDF', bytes: pdf },
          { name: 'CON.txt', bytes: pdf },
          { name: 'what?:*.pdf', bytes: pdf },
          { name: ' .. ', bytes: pdf },
        ],
      }),
      'x.msg',
    );
    expect(email.attachments.map((a) => a.name)).toEqual([
      'evil.exe',
      'Complaint.pdf',
      'complaint (2).PDF',
      '_CON.txt',
      'what___.pdf',
      'Attachment 6',
    ]);
  });

  it('marks hidden (inline) attachments and lists an attached email as not saved separately', async () => {
    const email = await parseEmail(
      buildMsg({
        subject: 'Mixed',
        attachments: [
          { name: 'image001.png', bytes: pdf, hidden: true },
          { name: 'Earlier thread', bytes: new Uint8Array(0), method: 5 },
        ],
      }),
      'x.msg',
    );
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0]).toMatchObject({ name: 'image001.png', inline: true });
    expect(email.skippedAttachments).toHaveLength(1);
    expect(email.skippedAttachments[0].name).toBe('Earlier thread');
  });
});

describe('parseEmail with a bad .msg file', () => {
  const good = buildMsg({ subject: 'Hello', body: 'x'.repeat(10_000), attachments: [{ name: 'a.pdf', bytes: new Uint8Array(20_000) }] });

  it('refuses a zero-byte file with a plain message', async () => {
    await expect(parseEmail(new Uint8Array(0), 'Empty.msg')).rejects.toThrow(/arrived empty \(0 bytes\)/);
  });

  it('refuses a file that is not named .msg or .eml', async () => {
    await expect(parseEmail(good, 'Complaint.pdf')).rejects.toThrow(/"Complaint.pdf" is not an email file/);
  });

  it('refuses a file over the size limit without reading it', async () => {
    const huge = new Uint8Array(150 * 1024 * 1024 + 1);
    await expect(parseEmail(huge, 'Huge.msg')).rejects.toThrow(/too large to read here/);
  });

  it.each([
    ['cut off after the header', 512],
    ['cut off part-way', Math.floor(good.byteLength / 2)],
    ['missing its last bytes', good.byteLength - 700],
  ])('gives a plain EmailReadError for a file %s', async (_, length) => {
    const error = await parseEmail(good.slice(0, length), 'Cut.msg').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EmailReadError);
    expect((error as Error).message).toMatch(/could not be read/);
  });

  it('gives a plain error, never a hang, for a sector chain that loops', async () => {
    const looped = good.slice();
    const view = new DataView(looped.buffer);
    // Point the first allocation-table sector's first entries at themselves.
    const fatSector = view.getUint32(0x4c, true);
    const fatAt = (fatSector + 1) * 512;
    for (let i = 0; i < 128; i += 1) view.setUint32(fatAt + i * 4, i, true);
    await expect(parseEmail(looped, 'Loop.msg')).rejects.toBeInstanceOf(EmailReadError);
  });

  it('gives a plain error for random bytes after a valid signature', async () => {
    const junk = new Uint8Array(4096);
    for (let i = 0; i < junk.length; i += 1) junk[i] = (i * 7919) & 0xff;
    junk.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(parseEmail(junk, 'Junk.msg')).rejects.toBeInstanceOf(EmailReadError);
  });

  it('says a compound file that is not an email (such as an old Word file) is not an Outlook email', async () => {
    const CFB = await import('cfb');
    const doc = CFB.utils.cfb_new();
    CFB.utils.cfb_add(doc, '/WordDocument', new Uint8Array(100));
    const bytes = Uint8Array.from(CFB.write(doc, { type: 'array', fileType: 'cfb' }) as ArrayLike<number>);
    await expect(parseEmail(bytes, 'Renamed.msg')).rejects.toThrow(/not an Outlook email/);
  });

  // Each took far longer than a second with patterns whose time grew with the square of the length.
  it.each([
    ['a subject that is a long run of nulls with text after it', { subject: `${'\u0000'.repeat(300_000)}Hello` }],
    ['a From header with a long address and no @', { transportHeaders: `From: ${'a'.repeat(300_000)}\r\n` }],
    ['a From header with many @ and no closing >', { transportHeaders: `From: <${'a@'.repeat(150_000)}\r\n` }],
    ['an HTML-only body of < with no >', { html: '<'.repeat(300_000) }],
  ])('reads a message with %s quickly', async (_, message) => {
    const bytes = buildMsg(message);
    const started = performance.now();
    await parseEmail(bytes, 'Hostile.msg');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('refuses bytes that are not a compound file', () => {
    expect(() => new CompoundFile(new Uint8Array(100))).toThrow(CompoundFileError);
  });
});
