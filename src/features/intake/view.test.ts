import { describe, expect, it } from 'vitest';

import { MAX_BODY_CHARS } from './parse';
import { ascii } from './testMessages';
import { readSavedEmail } from './view';

process.env.TZ = 'America/Los_Angeles';

const EML = `From: Dana Whitfield <dana@firm.example>
To: pi@example.com
Subject: Harlow subpoena
Date: Fri, 20 Nov 2026 12:30:00 -0500
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b1"

--b1
Content-Type: text/html; charset=utf-8

<p>Please serve <b>the witness</b> by Friday.</p><script>alert(1)</script><img src="http://tracker.example/x.png">
--b1
Content-Type: application/pdf; name="Complaint.pdf"
Content-Disposition: attachment; filename="Complaint.pdf"
Content-Transfer-Encoding: base64

JVBERi0xLjQ=
--b1--
`;

describe('readSavedEmail', () => {
  it('reads the saved file from the case folder and shows only text', async () => {
    const asked: string[] = [];
    const view = await readSavedEmail('Z:\\Cases\\Harlow', 'Harlow subpoena.eml', async (path) => {
      asked.push(path);
      return ascii(EML);
    });
    expect(asked).toEqual(['Z:\\Cases\\Harlow\\Harlow subpoena.eml']);
    expect(view).toMatchObject({
      subject: 'Harlow subpoena',
      senderName: 'Dana Whitfield',
      senderEmail: 'dana@firm.example',
      sentAt: '2026-11-20T09:30',
      bodyCut: false,
      attachments: [{ name: 'Complaint.pdf' }],
    });
    expect(view.bodyText).toContain('Please serve the witness by Friday.');
    expect(view.bodyText).not.toMatch(/<|script|alert|tracker/);
  });

  it('says plainly when the file is missing or too large', async () => {
    const missing = readSavedEmail('Z:\\Cases', 'Gone.eml', async () => {
      throw new Error('"Z:\\Cases\\Gone.eml" cannot be found. It may have been moved or renamed.');
    });
    await expect(missing).rejects.toThrow(/^The email could not be read from the case folder\. .*cannot be found/);
    const large = readSavedEmail('Z:\\Cases', 'Big.msg', async () => {
      throw new Error('"Z:\\Cases\\Big.msg" is larger than 150 MB, which is too large for PIToolkit to read. Open it from File Explorer instead.');
    });
    await expect(large).rejects.toThrow(/larger than 150 MB/);
  });

  it('says plainly when the file is not a readable email', async () => {
    await expect(readSavedEmail('Z:\\Cases', 'Empty.eml', async () => new Uint8Array())).rejects.toThrow(/arrived empty/);
    const notEmail = readSavedEmail('Z:\\Cases', 'Broken.msg', async () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]));
    await expect(notEmail).rejects.toThrow(/could not be read|damaged/);
  });

  it('marks a message cut to the longest text kept', async () => {
    const long = `From: a@b.example\nSubject: Long\n\n${'word '.repeat(MAX_BODY_CHARS)}\n`;
    const view = await readSavedEmail('Z:\\Cases', 'Long.eml', async () => ascii(long));
    expect(view.bodyCut).toBe(true);
  });
});
