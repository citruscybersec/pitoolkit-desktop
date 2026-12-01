import { beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../lib/db';
import { createCase, updateCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import {
  ServiceAttemptMissingError,
  ServiceJobMissingError,
  addAttempt,
  cancelJob,
  createJob,
  deleteAttempt,
  deleteJob,
  getJob,
  listAttempts,
  listJobsForCase,
  listOpenJobs,
  markNotServed,
  recordService,
  reopenJob,
  serviceCalendarEvents,
  updateAttempt,
  updateJob,
} from './repo';
import type { AttemptInput, JobInput, ServiceRecordInput } from './rules';

let db: Db;
let caseId: number;

const jobInput: JobInput = {
  recipientName: 'Ray Castillo',
  recipientContactId: null,
  documents: 'Deposition subpoena',
  serviceAddress: '18 Elm St',
  deadline: '2026-12-10',
  courtDate: null,
  instructions: 'Evenings only',
  feeCents: 7500,
};

const attempt = (attemptedAt: string, outcome: AttemptInput['outcome'] = 'no_answer'): AttemptInput => ({
  attemptedAt,
  address: '18 Elm St',
  outcome,
  notes: '',
});

const served: ServiceRecordInput = {
  servedAt: '2026-12-03T18:40',
  servedTo: 'Ray Castillo',
  servedRelationship: '',
  servedMethod: 'personal',
  servedAddress: '18 Elm St',
  servedDescription: 'Male, about 50',
};

async function bill(jobId: number): Promise<void> {
  const invoice = await db.execute(
    `INSERT INTO invoices (case_id, number, issue_date) VALUES ($1, 'INV-0042', '2026-12-05')`,
    [caseId],
  );
  // Stands in for billing, the only feature that writes invoice_id.
  await db.execute('UPDATE service_jobs SET invoice_id = $1 WHERE id = $2', [invoice.lastInsertId, jobId]);
}

beforeEach(async () => {
  db = await createTestDb();
  caseId = (await createCase({ title: 'Harlow v. Brennan', folderPath: 'Z:\\Cases\\Harlow' })).id;
});

describe('creating and editing jobs', () => {
  it('stores every field exactly as typed', async () => {
    const contact = await createContact({ name: 'Ray Castillo' });
    const typed: JobInput = {
      ...jobInput,
      recipientName: '  Ray  Castillo ',
      recipientContactId: contact.id,
      serviceAddress: ' Apt 4\n18 Elm St ',
    };
    const job = await createJob(caseId, typed);
    expect(job).toMatchObject({
      ...typed,
      caseId,
      caseTitle: 'Harlow v. Brennan',
      status: 'open',
      servedAt: null,
      servedMethod: '',
      invoiceId: null,
      attemptCount: 0,
      firstAttemptAt: null,
    });
    expect(await getJob(job.id)).toEqual(job);
  });

  it('refuses a blank recipient and a case that does not exist, in plain words', async () => {
    await expect(createJob(caseId, { ...jobInput, recipientName: ' ' })).rejects.toThrow(/Enter the name/);
    await expect(createJob(999, jobInput)).rejects.toThrow(/its case or the linked contact no longer exists/);
  });

  it('saves edits and reports a job deleted in the meantime', async () => {
    const job = await createJob(caseId, jobInput);
    const edited = await updateJob(job.id, { ...jobInput, documents: 'Subpoena duces tecum', deadline: null, feeCents: 9000 });
    expect(edited).toMatchObject({ documents: 'Subpoena duces tecum', deadline: null, feeCents: 9000 });
    await deleteJob(job.id);
    await expect(updateJob(job.id, jobInput)).rejects.toBeInstanceOf(ServiceJobMissingError);
  });

  it('removes a job’s attempts with it', async () => {
    const job = await createJob(caseId, jobInput);
    await addAttempt(job.id, attempt('2026-12-01T09:15'));
    await deleteJob(job.id);
    expect(await getJob(job.id)).toBeNull();
    expect(await db.select('SELECT id FROM service_attempts')).toEqual([]);
  });
});

describe('the fee lock when billed', () => {
  it('keeps a billed job’s fee and saves nothing when the fee is changed', async () => {
    const job = await createJob(caseId, jobInput);
    await bill(job.id);
    await expect(updateJob(job.id, { ...jobInput, documents: 'Changed', feeCents: 1 })).rejects.toThrow(
      'This job is on invoice INV-0042, so its fee cannot be changed: they are printed on the invoice. None of your changes were saved. While the invoice is a draft, you can take the job off it and then change them.',
    );
    expect(await getJob(job.id)).toMatchObject({ feeCents: 7500, documents: 'Deposition subpoena', invoiceNumber: 'INV-0042' });
  });

  it('keeps a billed job’s recipient name, which is printed on the invoice, and saves nothing', async () => {
    const job = await createJob(caseId, jobInput);
    await bill(job.id);
    await expect(updateJob(job.id, { ...jobInput, documents: 'Changed', recipientName: 'Someone Else' })).rejects.toThrow(
      'This job is on invoice INV-0042, so the recipient’s name cannot be changed: they are printed on the invoice. None of your changes were saved. While the invoice is a draft, you can take the job off it and then change them.',
    );
    await expect(updateJob(job.id, { ...jobInput, recipientName: 'Ray Castillo ' })).rejects.toThrow(/recipient’s name cannot be changed/);
    await expect(updateJob(job.id, { ...jobInput, recipientName: 'X', feeCents: 1 })).rejects.toThrow(
      /so its fee and the recipient’s name cannot be changed/,
    );
    expect(await getJob(job.id)).toMatchObject({ recipientName: 'Ray Castillo', feeCents: 7500, documents: 'Deposition subpoena' });
  });

  it('lets the recipient name of an unbilled job change', async () => {
    const job = await createJob(caseId, jobInput);
    expect(await updateJob(job.id, { ...jobInput, recipientName: 'Raymond Castillo' })).toMatchObject({ recipientName: 'Raymond Castillo' });
  });

  it('still lets the other details of a billed job be edited', async () => {
    const job = await createJob(caseId, jobInput);
    await bill(job.id);
    expect(await updateJob(job.id, { ...jobInput, documents: 'Changed' })).toMatchObject({ documents: 'Changed', feeCents: 7500 });
  });

  it('refuses to delete a billed job', async () => {
    const job = await createJob(caseId, jobInput);
    await bill(job.id);
    await expect(deleteJob(job.id)).rejects.toThrow(/is on invoice INV-0042, so it cannot be deleted/);
    expect(await getJob(job.id)).not.toBeNull();
  });

  it('never writes invoice_id', async () => {
    const job = await createJob(caseId, jobInput);
    await bill(job.id);
    await recordService(job.id, served);
    await reopenJob(job.id);
    await updateJob(job.id, jobInput);
    expect((await getJob(job.id))?.invoiceId).not.toBeNull();
  });
});

describe('attempts', () => {
  it('are listed oldest first and numbered from 1, whatever order they were entered in', async () => {
    const job = await createJob(caseId, jobInput);
    await addAttempt(job.id, attempt('2026-12-03T18:40'));
    await addAttempt(job.id, attempt('2026-12-01T09:15'));
    await addAttempt(job.id, attempt('2026-12-02T19:30'));
    const listed = await listAttempts(job.id);
    expect(listed.map((a) => [a.number, a.attemptedAt])).toEqual([
      [1, '2026-12-01T09:15'],
      [2, '2026-12-02T19:30'],
      [3, '2026-12-03T18:40'],
    ]);
    expect(await getJob(job.id)).toMatchObject({ attemptCount: 3, firstAttemptAt: '2026-12-01T09:15' });
  });

  it('keep entry order for two attempts in the same minute, and renumber after an edit or delete', async () => {
    const job = await createJob(caseId, jobInput);
    const a = await addAttempt(job.id, attempt('2026-12-01T09:15'));
    const b = await addAttempt(job.id, attempt('2026-12-01T09:15', 'refused'));
    expect((await listAttempts(job.id)).map((x) => x.id)).toEqual([a.id, b.id]);
    const moved = await updateAttempt(a.id, { ...attempt('2026-12-04T10:00'), notes: 'Corrected time' });
    expect(moved).toMatchObject({ number: 2, notes: 'Corrected time' });
    await deleteAttempt(b.id);
    expect((await listAttempts(job.id)).map((x) => [x.number, x.id])).toEqual([[1, a.id]]);
  });

  it('store the address and notes exactly as typed', async () => {
    const job = await createJob(caseId, jobInput);
    const saved = await addAttempt(job.id, { attemptedAt: '2026-12-01T09:15', address: ' 18 Elm St \n', outcome: 'other', notes: ' gate locked ' });
    expect(saved).toMatchObject({ address: ' 18 Elm St \n', notes: ' gate locked ' });
  });

  it('report a job or attempt deleted while its screen is open', async () => {
    const job = await createJob(caseId, jobInput);
    const a = await addAttempt(job.id, attempt('2026-12-01T09:15'));
    await deleteJob(job.id);
    await expect(addAttempt(job.id, attempt('2026-12-02T09:15'))).rejects.toBeInstanceOf(ServiceJobMissingError);
    await expect(updateAttempt(a.id, attempt('2026-12-02T09:15'))).rejects.toBeInstanceOf(ServiceAttemptMissingError);
  });

  it('cannot be changed so that service comes before the first attempt', async () => {
    const job = await createJob(caseId, jobInput);
    const early = await addAttempt(job.id, attempt('2026-12-01T09:15'));
    const later = await addAttempt(job.id, attempt('2026-12-05T09:15'));
    await recordService(job.id, served); // 2026-12-03T18:40
    await expect(deleteAttempt(early.id)).rejects.toThrow(/cannot be earlier than the first attempt/);
    await expect(updateAttempt(early.id, attempt('2026-12-04T09:00'))).rejects.toThrow(/cannot be earlier than the first attempt/);
    // An attempt after service is allowed while an earlier one remains.
    await updateAttempt(later.id, attempt('2026-12-06T09:00'));
    expect(await listAttempts(job.id)).toHaveLength(2);
  });
});

describe('status changes', () => {
  it('records service in one step and keeps every value as typed', async () => {
    const job = await createJob(caseId, jobInput);
    await addAttempt(job.id, attempt('2026-12-01T09:15'));
    const typed = { ...served, servedDescription: ' Male,  about 50 ', servedAddress: 'Apt 4\n18 Elm St' };
    expect(await recordService(job.id, typed)).toMatchObject({ ...typed, status: 'served' });
  });

  it('refuses service with no time or no method', async () => {
    const job = await createJob(caseId, jobInput);
    await expect(recordService(job.id, { ...served, servedAt: '' })).rejects.toThrow('Enter the date and time the papers were served.');
    await expect(recordService(job.id, { ...served, servedMethod: '' })).rejects.toThrow('Choose how the papers were served.');
    expect((await getJob(job.id))?.status).toBe('open');
  });

  it('refuses a time of service earlier than the first attempt', async () => {
    const job = await createJob(caseId, jobInput);
    await addAttempt(job.id, attempt('2026-12-04T09:15'));
    await expect(recordService(job.id, served)).rejects.toThrow(/earlier than the first attempt/);
    expect(await getJob(job.id)).toMatchObject({ status: 'open', servedAt: null });
  });

  it('allows service after the serve-by date', async () => {
    const job = await createJob(caseId, jobInput);
    expect(await recordService(job.id, { ...served, servedAt: '2026-12-20T08:00' })).toMatchObject({ status: 'served' });
  });

  it('lets a served job’s record be corrected, but not a closed job be served until reopened', async () => {
    const job = await createJob(caseId, jobInput);
    await recordService(job.id, served);
    expect(await recordService(job.id, { ...served, servedDescription: 'Corrected' })).toMatchObject({ servedDescription: 'Corrected' });
    const other = await createJob(caseId, jobInput);
    await cancelJob(other.id, '');
    await expect(recordService(other.id, served)).rejects.toThrow(/Reopen the job first/);
  });

  it('marks a job not served only with diligence notes', async () => {
    const job = await createJob(caseId, jobInput);
    await expect(markNotServed(job.id, '  ')).rejects.toThrow(/Describe the efforts/);
    expect(await markNotServed(job.id, 'Four attempts; moved away.')).toMatchObject({
      status: 'not_served',
      outcomeNotes: 'Four attempts; moved away.',
    });
    await expect(markNotServed(job.id, 'Again')).rejects.toThrow(/no longer open/);
  });

  it('cancels and reopens, keeping what was recorded', async () => {
    const job = await createJob(caseId, jobInput);
    await recordService(job.id, served);
    const reopened = await reopenJob(job.id);
    expect(reopened).toMatchObject({ status: 'open', servedAt: served.servedAt, servedDescription: served.servedDescription });
    expect(await cancelJob(job.id, 'Client withdrew')).toMatchObject({ status: 'cancelled', outcomeNotes: 'Client withdrew' });
    expect(await reopenJob(job.id)).toMatchObject({ status: 'open', outcomeNotes: 'Client withdrew' });
  });

  it('reports a job deleted before a status change', async () => {
    const job = await createJob(caseId, jobInput);
    await deleteJob(job.id);
    await expect(recordService(job.id, served)).rejects.toBeInstanceOf(ServiceJobMissingError);
    await expect(cancelJob(job.id, '')).rejects.toBeInstanceOf(ServiceJobMissingError);
    await expect(reopenJob(job.id)).rejects.toBeInstanceOf(ServiceJobMissingError);
  });
});

describe('lists', () => {
  it('lists open jobs across cases, soonest serve-by date first and undated last', async () => {
    const second = (await createCase({ title: 'Okafor', folderPath: 'Z:\\Cases\\Okafor' })).id;
    const undated = await createJob(caseId, { ...jobInput, recipientName: 'Undated', deadline: null });
    const late = await createJob(second, { ...jobInput, recipientName: 'Late', deadline: '2026-12-20' });
    const soon = await createJob(caseId, { ...jobInput, recipientName: 'Soon', deadline: '2026-12-01' });
    const done = await createJob(caseId, { ...jobInput, recipientName: 'Done', deadline: '2026-11-01' });
    await recordService(done.id, served);
    expect((await listOpenJobs()).map((job) => job.id)).toEqual([soon.id, late.id, undated.id]);
    expect((await listJobsForCase(caseId)).map((job) => job.id)).toEqual([soon.id, undated.id, done.id]);
    expect((await listJobsForCase(second))[0].caseTitle).toBe('Okafor');
  });
});

describe('jobs on closed cases', () => {
  it('are left off the calendar and the Service of process list but stay on the case’s own Service of process tab; jobs on hold stay everywhere', async () => {
    const closedCase = (await createCase({ title: 'Closed', folderPath: 'Z:\\Cases\\Closed' })).id;
    const heldCase = (await createCase({ title: 'Held', folderPath: 'Z:\\Cases\\Held' })).id;
    const open = await createJob(caseId, { ...jobInput, deadline: '2026-11-20' });
    const onClosed = await createJob(closedCase, { ...jobInput, deadline: '2026-11-20' });
    const onHeld = await createJob(heldCase, { ...jobInput, deadline: '2026-11-21' });
    await updateCase(closedCase, { status: 'closed', closedAt: '2026-11-21T10:00' });
    await updateCase(heldCase, { status: 'on_hold' });

    expect((await serviceCalendarEvents('1970-01-01', '2026-12-31')).map((e) => e.id)).toEqual([`service-${open.id}`, `service-${onHeld.id}`]);
    expect((await listOpenJobs()).map((job) => job.id)).toEqual([open.id, onHeld.id]);
    expect((await listJobsForCase(closedCase)).map((job) => job.id)).toEqual([onClosed.id]);
    expect((await listJobsForCase(heldCase)).map((job) => job.id)).toEqual([onHeld.id]);

    await updateCase(closedCase, { status: 'open', closedAt: null });
    expect((await serviceCalendarEvents('1970-01-01', '2026-12-31')).map((e) => e.id)).toEqual([
      `service-${open.id}`,
      `service-${onClosed.id}`,
      `service-${onHeld.id}`,
    ]);
  });
});

describe('calendar events', () => {
  it('returns open jobs with a serve-by date in the range, both ends included', async () => {
    const first = await createJob(caseId, { ...jobInput, deadline: '2026-12-01' });
    const last = await createJob(caseId, { ...jobInput, recipientName: 'Lee Park', deadline: '2026-12-31' });
    await createJob(caseId, { ...jobInput, deadline: '2026-11-30' });
    await createJob(caseId, { ...jobInput, deadline: '2027-01-01' });
    await createJob(caseId, { ...jobInput, deadline: null });
    const servedJob = await createJob(caseId, { ...jobInput, deadline: '2026-12-15' });
    await recordService(servedJob.id, served);
    const cancelled = await createJob(caseId, { ...jobInput, deadline: '2026-12-15' });
    await cancelJob(cancelled.id, '');
    const notServed = await createJob(caseId, { ...jobInput, deadline: '2026-12-15' });
    await markNotServed(notServed.id, 'Moved away');

    expect(await serviceCalendarEvents('2026-12-01', '2026-12-31')).toEqual([
      {
        id: `service-${first.id}`,
        date: '2026-12-01',
        title: 'Serve-by date: Ray Castillo (Harlow v. Brennan)',
        kind: 'deadline',
        caseId,
        link: `/service/${first.id}`,
        done: false,
      },
      {
        id: `service-${last.id}`,
        date: '2026-12-31',
        title: 'Serve-by date: Lee Park (Harlow v. Brennan)',
        kind: 'deadline',
        caseId,
        link: `/service/${last.id}`,
        done: false,
      },
    ]);
    expect(await serviceCalendarEvents('2026-12-31', '2026-12-31')).toHaveLength(1);
  });

  it('refuses a range that is not made of real dates', async () => {
    await expect(serviceCalendarEvents('2026-12-01', 'soon')).rejects.toThrow(/not real dates/);
  });

  it('gives each court date of a job not cancelled, on a case not closed, as a court date', async () => {
    const open = await createJob(caseId, { ...jobInput, deadline: null, courtDate: '2026-12-18' });
    const servedJob = await createJob(caseId, { ...jobInput, recipientName: 'Lee Park', deadline: null, courtDate: '2026-12-04' });
    await recordService(servedJob.id, served);
    const notServed = await createJob(caseId, { ...jobInput, recipientName: 'Ana Ruiz', deadline: null, courtDate: '2026-12-20' });
    await markNotServed(notServed.id, 'Moved away');
    const cancelled = await createJob(caseId, { ...jobInput, deadline: null, courtDate: '2026-12-10' });
    await cancelJob(cancelled.id, '');
    await createJob(caseId, { ...jobInput, deadline: null, courtDate: '2027-01-05' });
    const events = await serviceCalendarEvents('2026-12-01', '2026-12-31');
    expect(events.map((event) => [event.id, event.date, event.kind])).toEqual([
      [`service-court-${servedJob.id}`, '2026-12-04', 'court_date'],
      [`service-court-${open.id}`, '2026-12-18', 'court_date'],
      [`service-court-${notServed.id}`, '2026-12-20', 'court_date'],
    ]);
    expect(events[0]).toEqual({
      id: `service-court-${servedJob.id}`,
      date: '2026-12-04',
      title: 'Court date: Lee Park (Harlow v. Brennan)',
      kind: 'court_date',
      caseId,
      link: `/service/${servedJob.id}`,
    });
    // Today asks only for what is still to come before its day: a past court date is over, not overdue.
    expect((await serviceCalendarEvents('2026-11-01', '2026-12-31', { openOnlyBefore: '2026-12-10' })).map((event) => event.date)).toEqual([
      '2026-12-18',
      '2026-12-20',
    ]);
    // A closed case's court dates leave the calendar with it.
    await updateCase(caseId, { status: 'closed', closedAt: '2026-11-30T12:00' });
    expect(await serviceCalendarEvents('2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('keeps, changes and clears a job’s court date, and refuses one that is not a date', async () => {
    const job = await createJob(caseId, { ...jobInput, courtDate: '2026-12-18' });
    expect(job.courtDate).toBe('2026-12-18');
    expect((await updateJob(job.id, { ...jobInput, courtDate: '2027-01-08' })).courtDate).toBe('2027-01-08');
    expect((await updateJob(job.id, { ...jobInput, courtDate: null })).courtDate).toBeNull();
    await expect(updateJob(job.id, { ...jobInput, courtDate: '2026-02-30' })).rejects.toThrow('Enter the court date as a real date, or leave it empty.');
  });
});
