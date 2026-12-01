// A new job, case or contact whose second write fails: the record is saved,
// the form closes as usual, and the PI is told on the record's page what was
// not saved and how to add it. And an edit that saved only in part says
// only what is true: what was saved, what may not have been, what to do.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, textOf, type TestElement, type TestWindow } from '../app/testDom';
import { createJob, EXTRA_FEES_NOT_SAVED, EXTRA_FEES_PARTLY_SAVED, getJob, updateJob } from '../features/service/repo';
import type { JobInput } from '../features/service/rules';
import { PartlySavedError, saveFailureMessage } from '../lib/errors';
import { WHATS_NEW_LAST_SEEN } from '../features/whatsnew/repo';
import { DbError, setDbForTests, type Db } from '../lib/db';
import { setSetting } from '../lib/settings';
import { arrivalKey, leaveArrivalNotice } from '../shared/arrivalNotice';
import { CASE_SERVICES_NOT_SAVED, createCase, getCase, updateCase } from '../shared/cases';
import { CONTACT_CATEGORIES_NOT_SAVED, createContact, getContact, updateContact } from '../shared/contacts';
import { createTestDb } from './db';

const { App } = await import('../app/App');

let db: Db;

/** `db`, but every statement matching `pattern` fails as a locked database would. */
function failing(pattern: RegExp): Db {
  return {
    select: (sql, params) => db.select(sql, params),
    execute: (sql, params) => (pattern.test(sql) ? Promise.reject(new DbError('database is locked')) : db.execute(sql, params)),
  };
}

/** `db`, but `before` runs once, just before the first statement matching `pattern`. */
function interrupted(pattern: RegExp, before: () => Promise<unknown>): Db {
  let done = false;
  return {
    select: (sql, params) => db.select(sql, params),
    async execute(sql, params) {
      if (!done && pattern.test(sql)) {
        done = true;
        await before();
      }
      return db.execute(sql, params);
    },
  };
}

const jobInput = (extra: Partial<JobInput> = {}): JobInput => ({
  recipientName: 'Marcus Delaney',
  recipientContactId: null,
  documents: '',
  serviceAddress: '',
  deadline: null,
  courtDate: null,
  instructions: '',
  feeCents: 7500,
  ...extra,
});

/** Puts the job on a draft invoice, as billing does. */
async function putOnInvoice(caseId: number, jobId: number) {
  const invoice = await db.execute(`INSERT INTO invoices (case_id, number, issue_date) VALUES ($1, 'INV-1001', '2026-12-05')`, [caseId]);
  await db.execute('UPDATE service_jobs SET invoice_id = $1 WHERE id = $2', [invoice.lastInsertId, jobId]);
}

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db = await createTestDb();
});

afterEach(() => {
  setDbForTests(null);
  vi.restoreAllMocks();
});

describe('a create whose second write fails', () => {
  it('saves the job and returns a warning about its extra fees', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    setDbForTests(failing(/INSERT INTO service_job_fees/));
    const job = await createJob(record.id, {
      recipientName: 'Marcus Delaney',
      recipientContactId: null,
      documents: 'Deposition subpoena',
      serviceAddress: '18 Elm St',
      deadline: null,
      courtDate: null,
      instructions: '',
      feeCents: 7500,
      extraFees: [{ name: 'Out of county', amountCents: 2500 }],
    });
    expect(job.warning).toBe(EXTRA_FEES_NOT_SAVED);
    expect(job.warning).toBe('The job was added, but its extra fees were not saved. Add them with Edit job.');
    setDbForTests(db);
    expect((await getJob(job.id))?.feeCents).toBe(7500);
    expect((await getJob(job.id))?.extraFees).toEqual([]);
  });

  it('gives no warning when the extra fees are saved', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    const job = await createJob(record.id, {
      recipientName: 'Marcus Delaney',
      recipientContactId: null,
      documents: '',
      serviceAddress: '',
      deadline: null,
      courtDate: null,
      instructions: '',
      feeCents: 7500,
      extraFees: [{ name: 'Out of county', amountCents: 2500 }],
    });
    expect(job.warning).toBeUndefined();
    expect(job.extraFees).toHaveLength(1);
  });

  it('saves the case and returns a warning about its services', async () => {
    setDbForTests(failing(/INTO case_services/));
    const record = await createCase({ title: 'Lindqvist injury claim', folderPath: 'Z:\\Cases\\Lindqvist', services: ['surveillance'] });
    expect(record.warning).toBe(CASE_SERVICES_NOT_SAVED);
    setDbForTests(db);
    expect((await getCase(record.id))?.services).toEqual([]);
    expect((await createCase({ title: 'Second', folderPath: 'Z:\\Cases\\Second', services: ['surveillance'] })).warning).toBeUndefined();
  });

  it('saves the contact and returns a warning about its categories', async () => {
    setDbForTests(failing(/INTO contact_categories/));
    const contact = await createContact({ name: 'Sacramento County Records Office', kind: 'organisation', categories: ['records_provider'] });
    expect(contact.warning).toBe(CONTACT_CATEGORIES_NOT_SAVED);
    setDbForTests(db);
    expect((await getContact(contact.id))?.categories).toEqual([]);
    expect((await createContact({ name: 'Dana Whitfield', categories: ['vendor'] })).warning).toBeUndefined();
  });
});

describe('a new job whose extra fees were saved only in part', () => {
  it('says they may not all have been saved', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    // The fees are written, then reading the job back to check them fails once.
    let written = false;
    let failed = false;
    setDbForTests({
      async select(sql, params) {
        if (written && !failed) {
          failed = true;
          throw new DbError('database is locked');
        }
        return db.select(sql, params);
      },
      async execute(sql, params) {
        const result = await db.execute(sql, params);
        if (/INSERT INTO service_job_fees/.test(sql)) written = true;
        return result;
      },
    });
    const job = await createJob(record.id, jobInput({ extraFees: [{ name: 'Out of county', amountCents: 2500 }] }));
    expect(failed).toBe(true);
    expect(job.extraFees).toHaveLength(1);
    expect(job.warning).toBe('The job was added, but its extra fees may not all have been saved. Check them below and correct them with Edit job.');
    expect(job.warning).toBe(EXTRA_FEES_PARTLY_SAVED);
  });
});

describe('an edit that saved only in part', () => {
  it('a job: the details were saved, the extra fees may not all have been', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    const job = await createJob(record.id, jobInput());
    setDbForTests(failing(/INTO service_job_fees/));
    const error = await updateJob(job.id, jobInput({ instructions: 'Evenings only', extraFees: [{ name: 'Rush', amountCents: 4000 }] })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PartlySavedError);
    expect(saveFailureMessage('The job was not saved.', error)).toBe(
      'The job’s other details were saved. The extra fees may not all have been saved: database is locked. Check them on the job’s page and correct them with Edit job.',
    );
    setDbForTests(db);
    expect((await getJob(job.id))?.instructions).toBe('Evenings only');
  });

  it('a job put on an invoice while its fees were being saved: says what changed and what did not', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    const job = await createJob(record.id, jobInput({ extraFees: [{ name: 'Out of county', amountCents: 2500 }] }));
    const [kept] = job.extraFees;
    // The change to the kept fee lands; then the job goes on a draft, so the new fee is refused.
    setDbForTests(interrupted(/INSERT INTO service_job_fees/, () => putOnInvoice(record.id, job.id)));
    const error = await updateJob(
      job.id,
      jobInput({ extraFees: [{ id: kept.id, name: 'Out of county', amountCents: 3000 }, { name: 'Rush', amountCents: 4000 }] }),
    ).catch((e: unknown) => e);
    expect(saveFailureMessage('The job was not saved.', error)).toBe(
      'The job’s other details were saved. Only some of the extra fee changes were made: the job was put on invoice INV-1001 while it was being saved. It now has these extra fees: Out of county $30.00. While the invoice is a draft, you can take the job off it and then change them.',
    );

    // None of them landed.
    setDbForTests(db);
    const other = await createJob(record.id, jobInput({ extraFees: [{ name: 'Out of county', amountCents: 2500 }] }));
    setDbForTests(interrupted(/UPDATE service_job_fees/, () => db.execute("INSERT INTO invoices (case_id, number, issue_date) VALUES ($1, 'INV-1002', '2026-12-05')", [record.id]).then((invoice) => db.execute('UPDATE service_jobs SET invoice_id = $1 WHERE id = $2', [invoice.lastInsertId, other.id]))));
    const none = await updateJob(other.id, jobInput({ extraFees: [{ name: 'Rush', amountCents: 4000 }] })).catch((e: unknown) => e);
    expect(saveFailureMessage('The job was not saved.', none)).toBe(
      'The job’s other details were saved. The extra fees were not changed: the job was put on invoice INV-1002 while it was being saved. While the invoice is a draft, you can take the job off it and then change them.',
    );
  });

  it('a contact: the other changes were saved, the categories may not all have been', async () => {
    const contact = await createContact({ name: 'Dana Whitfield' });
    setDbForTests(failing(/INTO contact_categories/));
    const error = await updateContact(contact.id, { phone: '555-0100', categories: ['vendor'] }).catch((e: unknown) => e);
    expect(saveFailureMessage('The contact was not saved.', error)).toBe(
      'The contact’s other changes were saved, but its categories may not all have been: database is locked. Check the ticks under Categories and choose Save changes again.',
    );
    setDbForTests(db);
    expect((await getContact(contact.id))?.phone).toBe('555-0100');
  });

  it('a case: the other changes were saved, the services may not all have been', async () => {
    const record = await createCase({ title: 'Lindqvist injury claim', folderPath: 'Z:\\Cases\\Lindqvist' });
    setDbForTests(failing(/INTO case_services/));
    const error = await updateCase(record.id, { summary: 'Background check', services: ['background_check'] }).catch((e: unknown) => e);
    expect(saveFailureMessage('The changes were not saved.', error)).toBe(
      'The case’s other changes were saved, but its services may not all have been: database is locked. Check them and choose Save changes again.',
    );
    const only = await updateCase(record.id, { services: ['background_check'] }).catch((e: unknown) => e);
    expect(saveFailureMessage('The changes were not saved.', only)).toBe(
      'The services may not all have been saved: database is locked. Check them and choose Save changes again.',
    );
  });

  it('anything else is still not saved, with a full stop after the reason', () => {
    expect(saveFailureMessage('The job was not saved.', new Error('This job no longer exists.'))).toBe('The job was not saved. This job no longer exists.');
  });
});

describe('the page the PI lands on', () => {
  let dom: ReturnType<typeof installTestDom>;
  let win: TestWindow;
  let container: TestElement;
  let root: Root;

  async function settle() {
    for (let i = 0; i < 10; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
  }

  async function open(hash: string) {
    win.setHash(hash);
    await act(async () => root.render(<App />));
    await settle();
  }

  beforeEach(async () => {
    dom = installTestDom();
    win = dom.win;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
    container = win.document.createElement('div');
    win.document.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    dom.remove();
  });

  it('shows the warning left for a new job once, until dismissed', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    const job = await createJob(record.id, {
      recipientName: 'Marcus Delaney',
      recipientContactId: null,
      documents: '',
      serviceAddress: '',
      deadline: null,
      courtDate: null,
      instructions: '',
      feeCents: 7500,
    });
    leaveArrivalNotice(arrivalKey.job(job.id), EXTRA_FEES_NOT_SAVED);
    await open(`#/service/${job.id}`);
    expect(textOf(container)).toContain(EXTRA_FEES_NOT_SAVED);
    await act(async () => findByText(container, 'button', 'Dismiss')?.click());
    expect(textOf(container)).not.toContain(EXTRA_FEES_NOT_SAVED);
    // Not again on a later visit.
    await open('#/cases');
    await open(`#/service/${job.id}`);
    expect(textOf(container)).not.toContain(EXTRA_FEES_NOT_SAVED);
  });

  it('shows the warning left for a new case on whichever tab it opens', async () => {
    const record = await createCase({ title: 'Lindqvist injury claim', folderPath: 'Z:\\Cases\\Lindqvist' });
    leaveArrivalNotice(arrivalKey.case(record.id), CASE_SERVICES_NOT_SAVED);
    await open(`#/cases/${record.id}/overview`);
    expect(textOf(container)).toContain(CASE_SERVICES_NOT_SAVED);
    await open('#/cases');
    await open(`#/cases/${record.id}/overview`);
    expect(textOf(container)).not.toContain(CASE_SERVICES_NOT_SAVED);
  });

  it('shows the warning left for a new contact', async () => {
    const contact = await createContact({ name: 'Sacramento County Records Office', kind: 'organisation' });
    leaveArrivalNotice(arrivalKey.contact(contact.id), CONTACT_CATEGORIES_NOT_SAVED);
    await open(`#/contacts/${contact.id}`);
    expect(textOf(container)).toContain(CONTACT_CATEGORIES_NOT_SAVED);
  });
});
