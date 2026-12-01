// A new job, case or contact whose second write fails: the record is saved,
// the form closes as usual, and the PI is told on the record's page what was
// not saved and how to add it.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, textOf, type TestElement, type TestWindow } from '../app/testDom';
import { createJob, EXTRA_FEES_NOT_SAVED, getJob } from '../features/service/repo';
import { WHATS_NEW_LAST_SEEN } from '../features/whatsnew/repo';
import { DbError, setDbForTests, type Db } from '../lib/db';
import { setSetting } from '../lib/settings';
import { arrivalKey, leaveArrivalNotice } from '../shared/arrivalNotice';
import { CASE_SERVICES_NOT_SAVED, createCase, getCase } from '../shared/cases';
import { CONTACT_CATEGORIES_NOT_SAVED, createContact, getContact } from '../shared/contacts';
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
