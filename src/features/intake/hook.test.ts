import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setDbForTests } from '../../lib/db';
import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { markIntakeFile, onCaseFileSaved } from './hook';
import { listCaseEmails } from './repo';
import { ascii, buildMsg } from './testMessages';

process.env.TZ = 'America/Los_Angeles';

let caseId: number;
const folderPath = 'Z:\\Cases\\Harlow';

const saved = (name: string, bytes: Uint8Array) => ({
  caseId,
  folderPath,
  file: { name, path: `${folderPath}\\${name}`, size: bytes.byteLength },
  bytes,
});

beforeEach(async () => {
  await createTestDb();
  caseId = (await createCase({ title: 'Harlow', folderPath })).id;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('onCaseFileSaved', () => {
  it('reads a saved .msg and lists it on the case, not as the intake email', async () => {
    const msg = buildMsg({
      subject: 'More documents',
      senderName: 'Dana Whitfield',
      senderEmail: 'dana@firm.example',
      sentUtc: new Date(Date.UTC(2026, 10, 21, 18, 0)),
    });
    await onCaseFileSaved(saved('More documents.msg', msg));
    expect(await listCaseEmails(caseId)).toMatchObject([
      {
        fileName: 'More documents.msg',
        subject: 'More documents',
        senderName: 'Dana Whitfield',
        senderEmail: 'dana@firm.example',
        sentAt: '2026-11-21T10:00',
        isIntake: false,
      },
    ]);
  });

  it('reads a saved .eml, whatever the case of its extension', async () => {
    await onCaseFileSaved(saved('Note.EML', ascii('From: a@b.example\nSubject: A note\n\nx\n')));
    expect((await listCaseEmails(caseId))[0]).toMatchObject({ fileName: 'Note.EML', subject: 'A note', senderEmail: 'a@b.example' });
  });

  it('lists an unreadable email with its file name as the subject, without throwing', async () => {
    await expect(onCaseFileSaved(saved('Broken.msg', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3])))).resolves.toBeUndefined();
    await expect(onCaseFileSaved(saved('Empty.eml', new Uint8Array(0)))).resolves.toBeUndefined();
    const emails = await listCaseEmails(caseId);
    expect(emails.map((e) => [e.fileName, e.subject, e.senderEmail, e.sentAt])).toEqual([
      ['Empty.eml', 'Empty.eml', '', null],
      ['Broken.msg', 'Broken.msg', '', null],
    ]);
  });

  it('ignores files that are not emails', async () => {
    await onCaseFileSaved(saved('Complaint.pdf', ascii('%PDF')));
    await onCaseFileSaved(saved('notes.msg.txt', ascii('From: a@b.example\n\nx')));
    expect(await listCaseEmails(caseId)).toEqual([]);
  });

  it('leaves alone an email that intake is recording itself', async () => {
    markIntakeFile(caseId, 'Request.msg');
    await onCaseFileSaved(saved('request.MSG', buildMsg({ subject: 'x' })));
    expect(await listCaseEmails(caseId)).toEqual([]);
  });

  it('never throws, even when the database fails', async () => {
    setDbForTests({
      select: async () => {
        throw new Error('disk I/O error');
      },
      execute: async () => {
        throw new Error('disk I/O error');
      },
    });
    await expect(onCaseFileSaved(saved('Later.msg', buildMsg({ subject: 'x' })))).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
