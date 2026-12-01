// The section's name, and the job lists whose rows open the job: the sidebar's
// list of open jobs and the case's tab, drawn with React's real client
// renderer in the small test DOM against a test database.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installTestDom, TestElement, textOf } from '../../app/testDom';
import { setDbForTests } from '../../lib/db';
import { createCase, type CaseRecord } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { feature } from './index';
import { createJob } from './repo';
import { ServiceList } from './ServiceList';
import { ServiceTab } from './ServiceTab';

let dom: ReturnType<typeof installTestDom>;
let container: TestElement;
let root: Root;
let record: CaseRecord;
let jobId: number;

beforeEach(async () => {
  dom = installTestDom();
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await createTestDb();
  record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
  const job = await createJob(record.id, {
    recipientName: 'Ray Castillo',
    recipientContactId: null,
    documents: 'Deposition subpoena',
    serviceAddress: '18 Elm St',
    deadline: '2026-12-10',
    courtDate: '2026-12-17',
    instructions: '',
    feeCents: 0,
  });
  jobId = job.id;
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  setDbForTests(null);
});

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}

const rows = () => container.descendants().filter((el) => el.localName === 'tr' && el.parentNode && (el.parentNode as TestElement).localName === 'tbody');
const links = (within: TestElement) => within.descendants().filter((el) => el.localName === 'a');

/** The row opens the job: it is marked as a row that opens, and holds exactly one link that stretches over it, to the job. */
function expectRowOpensJob(row: TestElement) {
  expect(row.getAttribute('class')).toContain('service-row-link');
  const openers = links(row).filter((a) => (a.getAttribute('class') ?? '').split(' ').includes('service-row-open'));
  expect(openers).toHaveLength(1);
  expect(openers[0].getAttribute('href')).toBe(`#/service/${jobId}`);
  expect(textOf(openers[0])).toBe('Ray Castillo');
}

describe('the section name', () => {
  it('is "Service of process" in the sidebar and on the case tab; the addresses stay as they were', () => {
    expect(feature.nav).toEqual([{ label: 'Service of process', path: '/service', order: 25 }]);
    expect(feature.caseTabs?.map(({ id, label, order }) => ({ id, label, order }))).toEqual([
      { id: 'service', label: 'Service of process', order: 40 },
    ]);
    expect(feature.routes?.map((route) => route.path)).toEqual(['/service', '/service/:jobId']);
  });
});

describe('the list of open jobs', () => {
  it('is titled "Service of process", and each row opens its job', async () => {
    await act(async () => root.render(<ServiceList />));
    await settle();
    expect(textOf(container.descendants().find((el) => el.localName === 'h1')!)).toBe('Service of process');
    expect(textOf(container)).toContain('they stay on the case’s Service of process tab');
    expect(rows()).toHaveLength(1);
    expectRowOpensJob(rows()[0]);
    // The case link in the same row still goes to the case, not the job.
    const caseLink = links(rows()[0]).find((a) => textOf(a) === 'Harlow v. Brennan Logistics')!;
    expect(caseLink.getAttribute('href')).toBe(`#/cases/${record.id}/service`);
    expect(caseLink.getAttribute('class')).toBe('link');
    // The court date stays under the serve-by date in a row that opens.
    expect(textOf(rows()[0])).toContain('Court date');
  });

  it('keeps an overdue row marked as overdue as well', async () => {
    await createJob(record.id, {
      recipientName: 'Lena Ortiz',
      recipientContactId: null,
      documents: 'Summons',
      serviceAddress: '4 Oak Ave',
      deadline: '2020-01-15',
      courtDate: null,
      instructions: '',
      feeCents: 0,
    });
    await act(async () => root.render(<ServiceList />));
    await settle();
    // Soonest serve-by date first: the overdue job leads.
    const classes = (rows()[0].getAttribute('class') ?? '').split(' ');
    expect(classes).toEqual(['service-row-link', 'service-overdue']);
    expect(textOf(rows()[0])).toContain('Lena Ortiz');
  });
});

describe('the case tab', () => {
  it('opens a job from anywhere in its row', async () => {
    await act(async () => root.render(<ServiceTab record={record} />));
    await settle();
    expect(rows()).toHaveLength(1);
    expectRowOpensJob(rows()[0]);
    expect(textOf(rows()[0])).toContain('Court date');
  });
});
