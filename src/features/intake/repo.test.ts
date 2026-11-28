import { beforeEach, describe, expect, it } from 'vitest';

import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { listCaseEmails, recordCaseEmail, recordIntakeEmail } from './repo';

let caseId: number;
let otherCaseId: number;

beforeEach(async () => {
  await createTestDb();
  caseId = (await createCase({ title: 'Harlow', folderPath: 'Z:\\Cases\\Harlow' })).id;
  otherCaseId = (await createCase({ title: 'Other', folderPath: 'Z:\\Cases\\Other' })).id;
});

describe('case emails', () => {
  it('lists nothing for a case with no emails', async () => {
    expect(await listCaseEmails(caseId)).toEqual([]);
  });

  it('records an email and reads every field back', async () => {
    expect(
      await recordCaseEmail({
        caseId,
        fileName: '  Request.msg ',
        subject: ' Request ',
        senderName: 'Dana',
        senderEmail: 'dana@firm.example',
        sentAt: '2026-11-20T09:30',
      }),
    ).toBe(true);
    const [email] = await listCaseEmails(caseId);
    expect(email).toMatchObject({
      caseId,
      fileName: 'Request.msg',
      subject: 'Request',
      senderName: 'Dana',
      senderEmail: 'dana@firm.example',
      sentAt: '2026-11-20T09:30',
      isIntake: false,
    });
    expect(typeof email.id).toBe('number');
    expect(email.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('keeps each case to its own emails', async () => {
    await recordCaseEmail({ caseId, fileName: 'a.msg' });
    await recordCaseEmail({ caseId: otherCaseId, fileName: 'b.msg' });
    expect((await listCaseEmails(caseId)).map((e) => e.fileName)).toEqual(['a.msg']);
  });

  it('does not record the same file twice on a case, and leaves the first record alone', async () => {
    await recordCaseEmail({ caseId, fileName: 'a.msg', subject: 'First' });
    expect(await recordCaseEmail({ caseId, fileName: 'a.msg', subject: 'Second' })).toBe(false);
    const emails = await listCaseEmails(caseId);
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toBe('First');
  });

  it('marks an already-recorded file as the intake email, updating its details', async () => {
    await recordCaseEmail({ caseId, fileName: 'a.msg', subject: 'a.msg' });
    await recordIntakeEmail({ caseId, fileName: 'a.msg', subject: 'Real subject', senderEmail: 'x@y.example' });
    const emails = await listCaseEmails(caseId);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ subject: 'Real subject', senderEmail: 'x@y.example', isIntake: true });
  });

  it('a later ordinary record does not take away the intake mark', async () => {
    await recordIntakeEmail({ caseId, fileName: 'a.msg', subject: 'Intake' });
    await recordCaseEmail({ caseId, fileName: 'a.msg', subject: 'Again' });
    expect((await listCaseEmails(caseId))[0]).toMatchObject({ subject: 'Intake', isIntake: true });
  });

  it('lists the intake email first, then newest sent first, with undated emails last', async () => {
    await recordCaseEmail({ caseId, fileName: 'old.msg', sentAt: '2026-01-02T08:00' });
    await recordCaseEmail({ caseId, fileName: 'undated.msg' });
    await recordCaseEmail({ caseId, fileName: 'new.msg', sentAt: '2026-11-25T08:00' });
    await recordIntakeEmail({ caseId, fileName: 'intake.msg', sentAt: '2025-12-31T23:59' });
    expect((await listCaseEmails(caseId)).map((e) => e.fileName)).toEqual(['intake.msg', 'new.msg', 'old.msg', 'undated.msg']);
  });

  it('refuses a blank file name and a sent date that is not local date-time', async () => {
    await expect(recordCaseEmail({ caseId, fileName: '  ' })).rejects.toThrow('The email has no file name.');
    await expect(recordCaseEmail({ caseId, fileName: 'a.msg', sentAt: '2026-11-20T17:30:00Z' })).rejects.toThrow(/local date and time/);
    expect(await listCaseEmails(caseId)).toEqual([]);
  });

  it('refuses an email for a case that does not exist', async () => {
    await expect(recordCaseEmail({ caseId: 9999, fileName: 'a.msg' })).rejects.toThrow(/FOREIGN KEY/);
  });
});
