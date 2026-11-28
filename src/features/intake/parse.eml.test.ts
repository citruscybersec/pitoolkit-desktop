import { describe, expect, it } from 'vitest';

import { EmailReadError, parseEmail } from './parse';
import { ascii } from './testMessages';

process.env.TZ = 'America/Los_Angeles';

const base64Lines = (bytes: Uint8Array) => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/.{1,76}/g, '$&\n');
};

describe('parseEmail with an .eml file', () => {
  it('reads a plain-text email', async () => {
    const email = await parseEmail(
      ascii(`From: Dana Whitfield <dana@firm.example>
To: pi@example.com
Subject: FW: Harlow subpoena
Date: Fri, 20 Nov 2026 12:30:00 -0500
Message-ID: <1@firm.example>

Please serve the witness by Friday.
`),
      'Harlow.eml',
    );
    expect(email).toMatchObject({
      subject: 'FW: Harlow subpoena',
      senderName: 'Dana Whitfield',
      senderEmail: 'dana@firm.example',
      // 17:30 UTC is 09:30 in Los Angeles.
      sentAt: '2026-11-20T09:30',
      attachments: [],
    });
    expect(email.bodyText).toBe('Please serve the witness by Friday.');
  });

  it('reads a multipart email with an attachment', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4 complaint');
    const email = await parseEmail(
      ascii(`From: dana@firm.example
Subject: Complaint attached
Date: Fri, 20 Nov 2026 17:30:00 +0000
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b1"

--b1
Content-Type: text/plain; charset=utf-8

See attached.
--b1
Content-Type: application/pdf; name="Complaint.pdf"
Content-Disposition: attachment; filename="Complaint.pdf"
Content-Transfer-Encoding: base64

${base64Lines(pdf)}--b1--
`),
      'x.eml',
    );
    expect(email.senderName).toBe('');
    expect(email.senderEmail).toBe('dana@firm.example');
    expect(email.bodyText).toBe('See attached.');
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0].name).toBe('Complaint.pdf');
    expect(new TextDecoder().decode(email.attachments[0].bytes)).toBe('%PDF-1.4 complaint');
  });

  it('decodes an encoded-word subject and sender name with non-ASCII characters', async () => {
    const email = await parseEmail(
      ascii(`From: =?UTF-8?B?Sm9zw6kgTsO6w7Fleg==?= <jose@firm.example>
Subject: =?UTF-8?Q?Re:_Caf=C3=A9_M=C3=BCller_=E2=80=94_service?=
Date: Fri, 20 Nov 2026 17:30:00 +0000

x
`),
      'x.eml',
    );
    expect(email.subject).toBe('Re: Café Müller — service');
    expect(email.senderName).toBe('José Núñez');
  });

  it('decodes quoted-printable and base64 bodies', async () => {
    const qp = await parseEmail(
      ascii(`From: a@b.example
Subject: qp
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: quoted-printable

Caf=C3=A9 on the corner, a very long line that is wrapped by a soft line br=
eak here.
`),
      'qp.eml',
    );
    expect(qp.bodyText).toBe('Café on the corner, a very long line that is wrapped by a soft line break here.');

    const b64 = await parseEmail(
      ascii(`From: a@b.example
Subject: b64
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: base64

${base64Lines(new TextEncoder().encode('Serve at 5 p.m. — ask for Ms. Ødegaard.'))}`),
      'b64.eml',
    );
    expect(b64.bodyText).toBe('Serve at 5 p.m. — ask for Ms. Ødegaard.');
  });

  it('gives a null sent date when the Date header is missing or unreadable', async () => {
    const missing = await parseEmail(ascii('From: a@b.example\nSubject: No date\n\nx\n'), 'x.eml');
    expect(missing.sentAt).toBeNull();
    const garbage = await parseEmail(ascii('From: a@b.example\nSubject: Bad date\nDate: sometime soon\n\nx\n'), 'x.eml');
    expect(garbage.sentAt).toBeNull();
  });

  it('gives empty fields for an email with no subject and no sender', async () => {
    const email = await parseEmail(ascii('To: pi@example.com\nDate: Fri, 20 Nov 2026 17:30:00 +0000\n\nHello\n'), 'x.eml');
    expect(email).toMatchObject({ subject: '', senderName: '', senderEmail: '' });
  });

  it('names an attachment that has no file name, and makes unsafe names safe', async () => {
    const email = await parseEmail(
      ascii(`From: a@b.example
Subject: files
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b"

--b
Content-Type: text/plain

x
--b
Content-Type: application/pdf
Content-Disposition: attachment
Content-Transfer-Encoding: base64

JVBERg==
--b
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="../../etc/passwd"

secret
--b--
`),
      'x.eml',
    );
    expect(email.attachments.map((a) => a.name)).toEqual(['Attachment 1.pdf', 'passwd']);
  });

  it('refuses a text file that is not an email', async () => {
    const error = await parseEmail(ascii('Shopping list\n- milk\n- eggs\n'), 'list.eml').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EmailReadError);
    expect((error as Error).message).toMatch(/does not look like an email/);
  });

  it('refuses binary junk named .eml', async () => {
    const junk = new Uint8Array(2000);
    for (let i = 0; i < junk.length; i += 1) junk[i] = (i * 7919 + 3) & 0xff;
    await expect(parseEmail(junk, 'junk.eml')).rejects.toBeInstanceOf(EmailReadError);
  });

  it('reads an email that is cut off part-way, keeping what arrived', async () => {
    const email = await parseEmail(
      ascii(`From: a@b.example
Subject: Cut off
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b"

--b
Content-Type: text/plain

The start of the bo`),
      'cut.eml',
    );
    expect(email.subject).toBe('Cut off');
  });

  it('reads an Outlook message even when it is misnamed .eml, and internet mail misnamed .msg', async () => {
    const { buildMsg } = await import('./testMessages');
    expect((await parseEmail(buildMsg({ subject: 'Inside' }), 'wrong.eml')).subject).toBe('Inside');
    expect((await parseEmail(ascii('From: a@b.example\nSubject: Mime\n\nx\n'), 'wrong.msg')).subject).toBe('Mime');
  });

  it('reads a large attachment whole', async () => {
    const big = new Uint8Array(12 * 1024 * 1024);
    for (let i = 0; i < big.length; i += 4096) big[i] = (i / 4096) & 0xff;
    const email = await parseEmail(
      ascii(`From: a@b.example
Subject: Video
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b"

--b
Content-Type: video/mp4
Content-Disposition: attachment; filename="Surveillance.mp4"
Content-Transfer-Encoding: base64

${base64Lines(big)}--b--
`),
      'video.eml',
    );
    expect(email.attachments[0].name).toBe('Surveillance.mp4');
    expect(email.attachments[0].bytes.byteLength).toBe(big.byteLength);
    expect(email.attachments[0].bytes[4096 * 7]).toBe(7);
  });
});
