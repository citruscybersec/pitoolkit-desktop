// The PI's new fields as the screens show them: case type and services,
// contact categories and website, a service job's court date, extra fees and
// cost link, and the saved fee names in Settings. Rendered by React's real
// client renderer into the small test DOM, which models clicks but not typing.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, textOf, type TestElement, type TestWindow } from '../app/testDom';
import { seedCase, type SeededCase } from '../features/documents/fixtures';
import { WHATS_NEW_LAST_SEEN } from '../features/whatsnew/repo';
import { getDb, setDbForTests } from '../lib/db';
import { getSetting, SECTIONS_OFF, SERVICE_EXTRA_FEES, setSetting } from '../lib/settings';
import { setSectionsOffForTests } from '../lib/sections';
import { createContact } from '../shared/contacts';
import { createInvoice } from '../features/billing/repo';
import { createJob } from '../features/service/repo';
import { createTestDb } from './db';

const { App } = await import('../app/App');

let dom: ReturnType<typeof installTestDom>;
let win: TestWindow;
let container: TestElement;
let root: Root;
let seeded: SeededCase;

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function open(hash: string, off: string[] = []) {
  await setSetting(SECTIONS_OFF, off.join(','));
  setSectionsOffForTests(off as never);
  win.setHash(hash);
  await act(async () => root.render(<App />));
  await settle();
}

async function click(element: TestElement | undefined) {
  if (!element) throw new Error('Nothing to click.');
  await act(async () => {
    element.click();
  });
  await settle();
}

const text = () => textOf(container);
const linksTo = (prefix: string) =>
  container.descendants().filter((el) => el.localName === 'a' && (el.getAttribute('href') ?? '').startsWith(prefix)).map((el) => el.getAttribute('href'));

beforeEach(async () => {
  dom = installTestDom();
  win = dom.win;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  await createTestDb();
  seeded = await seedCase();
  await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
  container = win.document.createElement('div');
  win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  setDbForTests(null);
  setSectionsOffForTests([]);
  vi.restoreAllMocks();
});

describe('case type and services provided', () => {
  it('shows both on the case’s overview, and in the list with its filters', async () => {
    await open(`#/cases/${seeded.caseId}/overview`);
    expect(text()).toContain('Case typeInsurance defense');
    expect(text()).toContain('Services providedSurveillance, Background check');

    await open('#/cases?type=insurance_defense&service=background_check');
    expect(text()).toContain('Harlow v. Brennan Logistics');
    expect(text()).toContain('Insurance defenseSurveillance, Background check');
  });

  it('says so when no case has the type chosen', async () => {
    await open('#/cases?type=probate');
    expect(text()).toContain('No cases match');
    expect(text()).toContain('No cases match these filters. Choose “Any type”, “Any service” or “All cases” to see more.');
  });
});

describe('contact categories and website', () => {
  it('shows the labels in one row, Client first, and filters by category', async () => {
    await createContact({ name: 'Sacramento County Records Office', kind: 'organisation', categories: ['records_provider', 'court'], website: 'records.example.com' });
    await open('#/contacts');
    const marlow = text().slice(text().indexOf('Marlow & Pierce LLP'), text().indexOf('Marlow & Pierce LLP') + 60);
    expect(marlow).toMatch(/^Marlow & Pierce LLP\s*Organization\s*Client/);
    expect(text()).toMatch(/Sacramento County Records Office\s*Organization\s*Records provider\s*Court/);
    await open('#/contacts?category=court');
    expect(text()).toContain('Sacramento County Records Office');
    expect(text()).not.toContain('Marlow & Pierce LLP');
  });

  it('offers the website as a link to open, and the categories to tick', async () => {
    const office = await createContact({ name: 'Records office', kind: 'organisation', categories: ['records_provider'], website: 'records.example.com' });
    await open(`#/contacts/${office.id}`);
    expect(text()).toContain('Organization · Records provider');
    expect(findByText(container, 'button', 'Open records.example.com in your browser')).toBeDefined();
    expect(text()).toContain('Categories');
    for (const label of ['Subject', 'Vendor', 'Subcontractor', 'Database provider', 'Records provider', 'Law enforcement', 'Court']) {
      expect(findByText(container, 'span', label), label).toBeDefined();
    }
  });
});

describe('a service job', () => {
  it('shows its court date, its extra fees with the total, and a way to record a cost', async () => {
    await (await getDb()).execute(
      "INSERT INTO service_job_fees (job_id, name, amount_cents, sort_order) VALUES ($1, 'Out of county', 2500, 1)",
      [seeded.notServedJobId],
    );
    await (await getDb()).execute("UPDATE service_jobs SET court_date = '2026-12-18' WHERE id = $1", [seeded.notServedJobId]);
    await open(`#/service/${seeded.notServedJobId}`);
    expect(text()).toContain('Court dateDec 18, 2026');
    expect(text()).toContain('Extra feesOut of county: $25.00Fee and extra fees: $25.00');
    expect(linksTo('#/cases/')).toContain(`#/cases/${seeded.caseId}/billing?cost-for=Dana%20Ruiz`);
  });

  it('on an invoice with no flat fee, shows "No flat fee" rather than $0.00, with its extra fee under it', async () => {
    const job = await createJob(seeded.caseId, {
      recipientName: 'Ana Ruiz',
      recipientContactId: null,
      documents: '',
      serviceAddress: '',
      deadline: null,
      courtDate: null,
      instructions: '',
      feeCents: 0,
      extraFees: [{ name: 'Out of county', amountCents: 2500 }],
    });
    const { invoiceId } = await createInvoice(seeded.caseId, { timeIds: [], expenseIds: [], serviceJobIds: [job.id] });
    await open(`#/billing/invoices/${invoiceId}`);
    expect(text()).toMatch(/Service on Ana Ruiz.*No flat fee/);
    expect(text()).toMatch(/Out of county\s*Extra fee · service on Ana Ruiz\s*\$25\.00/);
    expect(text()).not.toContain('$0.00');
  });

  it('leaves the fees and the cost link out while Billing is off', async () => {
    await open(`#/service/${seeded.notServedJobId}`, ['billing']);
    expect(text()).not.toContain('Extra fees');
    expect(text()).not.toContain('Record a cost for this case');
  });

  it('opens the case’s billing with the request taken off the address', async () => {
    await open(`#/cases/${seeded.caseId}/billing?cost-for=Dana%20Ruiz`);
    expect(win.location.hash).toBe(`#/cases/${seeded.caseId}/billing`);
  });
});

describe('saved extra fees in Settings', () => {
  it('offers the suggestions once: No thanks saves an empty list', async () => {
    await open('#/settings');
    expect(text()).toContain('Extra fees for service jobs');
    expect(text()).toContain('Suggested: Out of county, Rush, Additional address.');
    await click(findByText(container, 'button', 'No thanks'));
    expect(await getSetting(SERVICE_EXTRA_FEES)).toBe('[]');
    expect(text()).not.toContain('Suggested:');
  });

  it('adds the suggestions when asked, with no usual amount yet', async () => {
    await open('#/settings');
    await click(findByText(container, 'button', 'Add these'));
    expect(JSON.parse((await getSetting(SERVICE_EXTRA_FEES)) ?? 'null')).toEqual([
      { name: 'Out of county', amountCents: null },
      { name: 'Rush', amountCents: null },
      { name: 'Additional address', amountCents: null },
    ]);
    expect(text()).toContain('The suggested fees were added. Set their usual amounts, then save.');
  });

  it('is not offered while Service of process or Billing is off', async () => {
    await open('#/settings', ['service']);
    expect(text()).not.toContain('Extra fees for service jobs');
  });
});
