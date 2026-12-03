// Sections switched off in Settings, seen through the whole app: what the
// sidebar and the screens show, what an old link to a part that is off
// shows, and how the places where one section meets another behave.
// Rendered by React's real client renderer into the small test DOM.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WHATS_NEW_LAST_SEEN } from '../features/whatsnew/repo';
import { seedCase, type SeededCase } from '../features/documents/fixtures';
import { getDb, setDbForTests } from '../lib/db';
import { SECTIONS_OFF, setSetting } from '../lib/settings';
import { setSectionOn, setSectionsOffForTests, type SectionId } from '../lib/sections';
import { createTestDb } from '../test/db';
import { findByText, installTestDom, textOf, type TestElement, type TestWindow } from './testDom';

const { App } = await import('./App');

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

async function go(hash: string) {
  await act(async () => {
    win.setHash(hash);
  });
  await settle();
}

/** Opens the app at `hash` with `off` saved as switched off, as after a restart. */
async function open(hash: string, off: SectionId[] = []) {
  await setSetting(SECTIONS_OFF, off.join(','));
  win.setHash(hash);
  await act(async () => root.render(<App />));
  await settle();
}

async function turn(id: SectionId, on: boolean) {
  await act(async () => setSectionOn(id, on));
  await settle();
}

const text = () => textOf(container);
const sidebar = () => container.descendants().filter((el) => el.localName === 'a' && el.getAttribute('class') === 'sidebar-item').map(textOf);
const headings = () => container.descendants().filter((el) => /^h[1-3]$/.test(el.localName)).map(textOf);
const buttons = () => container.descendants().filter((el) => el.localName === 'button').map(textOf);

async function idOf(sql: string): Promise<number> {
  const rows = await (await getDb()).select<{ id: number }>(sql, []);
  return rows[0].id;
}

beforeEach(async () => {
  dom = installTestDom();
  win = dom.win;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  await createTestDb();
  seeded = await seedCase();
  await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
  setSectionsOffForTests([]);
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

describe('the sidebar', () => {
  it('has every item with all sections on, and loses only the ones switched off, at once', async () => {
    await open('#/today');
    expect(sidebar()).toEqual(['Today', 'Cases', 'Contacts', 'Service of process', 'Calendar', 'Billing', 'Export', 'Settings']);
    await turn('billing', false);
    await turn('service', false);
    expect(sidebar()).toEqual(['Today', 'Cases', 'Contacts', 'Calendar', 'Export', 'Settings']);
    await turn('billing', true);
    expect(sidebar()).toEqual(['Today', 'Cases', 'Contacts', 'Calendar', 'Billing', 'Export', 'Settings']);
  });

  it('opens with the saved choice, never showing a section that is off', async () => {
    await open('#/today', ['export', 'billing']);
    expect(sidebar()).toEqual(['Today', 'Cases', 'Contacts', 'Service of process', 'Calendar', 'Settings']);
  });
});

describe('a part of the app whose section is off', () => {
  it('says so on its own screen, with the way to turn it on and a way back', async () => {
    await open(`#/billing/invoices/${seeded.sentInvoiceId}`, ['billing']);
    expect(text()).toContain('The Billing section is turned off.');
    expect(text()).not.toContain('Invoice 1');
    const turnOn = findByText(container, 'a', 'Turn it on in Settings');
    expect(turnOn?.getAttribute('href')).toBe('#/settings?section=sections');
    // Came from nowhere: the back link goes to the first sidebar screen.
    expect(container.descendants().some((el) => el.localName === 'a' && /Today/.test(textOf(el)) && el.getAttribute('class') === 'link back')).toBe(true);

    // Turned on again: the same address shows the screen, with nothing lost.
    await turn('billing', true);
    expect(text()).not.toContain('turned off');
    expect(headings()[0]).toMatch(/^Invoice/);
  });

  it('a case tab says so inside the case, and the case itself opens on Overview', async () => {
    await open(`#/cases/${seeded.caseId}/billing`, ['billing']);
    expect(text()).toContain('Harlow v. Brennan Logistics');
    expect(text()).toContain('The Billing section is turned off.');
    expect(findByText(container, 'a', 'Turn it on in Settings')).toBeDefined();
    const tabs = container.descendants().filter((el) => el.getAttribute('class') === 'tab').map(textOf);
    expect(tabs).not.toContain('Time & billing');
    expect(tabs).toContain('Overview');

    await go(`#/cases/${seeded.caseId}`);
    expect(win.location.hash).toBe(`#/cases/${seeded.caseId}/overview`);
  });

  it('a tab that never existed still says so as before', async () => {
    await open(`#/cases/${seeded.caseId}/mileage`);
    expect(text()).toContain('This case has no section called “mileage”.');
  });
});

describe('where one section meets another', () => {
  it('a surveillance session offers "Add as time" only with Billing, and its log document only with Documents', async () => {
    const sessionId = await idOf('SELECT id FROM surveillance_sessions WHERE ended_at IS NOT NULL ORDER BY id LIMIT 1');
    await open(`#/surveillance/${sessionId}`);
    expect(buttons()).toContain('Add as time…');
    expect(headings()).toContain('Word document');
    await turn('billing', false);
    expect(buttons()).not.toContain('Add as time…');
    expect(headings()).toContain('Word document');
    await turn('documents', false);
    expect(headings()).not.toContain('Word document');
  });

  it('a service job shows its fee only with Billing, and its proof document only with Documents', async () => {
    await open(`#/service/${seeded.servedJobId}`);
    expect(text()).toContain('Flat fee');
    expect(headings()).toContain('Word document');
    await turn('billing', false);
    expect(text()).not.toContain('Flat fee');
    expect(headings()).toContain('Word document');
    await turn('documents', false);
    expect(headings()).not.toContain('Word document');
    // The proof itself is the job's own record, so it stays.
    expect(text()).toContain('Martin Okafor');
  });

  it('an invoice offers its Word document only with Documents', async () => {
    await open(`#/billing/invoices/${seeded.sentInvoiceId}`);
    expect(headings()).toContain('Word document');
    await turn('documents', false);
    expect(headings()).not.toContain('Word document');
    expect(headings()[0]).toMatch(/^Invoice/);
  });

  it('the Documents tab offers only documents of sections that are on', async () => {
    await open(`#/cases/${seeded.caseId}/documents`);
    expect(headings()).toEqual(expect.arrayContaining(['Surveillance log', 'Proof of service', 'Invoices']));
    expect(text()).toContain('Surveillance sessions and logs');
    expect(text()).toContain('Service of papers');
    expect(text()).toContain('Evidence');
    await turn('surveillance', false);
    await turn('service', false);
    await turn('billing', false);
    await turn('evidence', false);
    expect(headings()).not.toContain('Surveillance log');
    expect(headings()).not.toContain('Proof of service');
    expect(headings()).not.toContain('Invoices');
    expect(text()).not.toContain('Surveillance sessions and logs');
    expect(text()).not.toContain('Service of papers');
    expect(text()).toContain('Investigation report');
    expect(text()).toContain('Case summary');
  });

  it('the Documents tab names only the templates of documents it offers', async () => {
    await open(`#/cases/${seeded.caseId}/documents`);
    const templates = () => {
      const card = container.descendants().find((el) => (el.getAttribute('class') ?? '').split(' ').includes('documents-templates'));
      return card ? textOf(card) : '';
    };
    expect(templates()).toContain('Invoice:');
    expect(templates()).toContain('proof-of-service.docx');
    await turn('surveillance', false);
    await turn('service', false);
    await turn('billing', false);
    expect(templates()).toContain('Investigation report:');
    expect(templates()).not.toContain('Invoice:');
    expect(templates()).not.toContain('Proof of service:');
    expect(templates()).not.toContain('Surveillance log:');
    expect(templates()).not.toContain('proof-of-service.docx');
  });

  it('the Time & billing tab keeps service fees already recorded, and does not mention them on a case with none', async () => {
    await open(`#/cases/${seeded.caseId}/billing`, ['service']);
    // This case has a service fee on an invoice: it is a billing record, so it stays.
    expect(headings()).toContain('Service fees');

    const db = await getDb();
    await db.execute("INSERT INTO cases (title, folder_path) VALUES ('Okafor estate', 'Z:\\Cases\\Okafor')", []);
    const other = await idOf("SELECT id FROM cases WHERE title = 'Okafor estate'");
    await go(`#/cases/${other}/billing`);
    expect(headings()).not.toContain('Service fees');
    expect(text()).not.toContain('Service fees not invoiced yet');
    await turn('service', true);
    expect(headings()).toContain('Service fees');
  });

  it('Export leaves out the billing export without Billing, and says an export includes sections that are off', async () => {
    await open('#/export');
    expect(headings()).toContain('Billing for a date range');
    expect(text()).not.toContain('Records in sections you turned off are included too.');
    await turn('surveillance', false);
    expect(text()).toContain('Records in sections you turned off are included too.');
    expect(headings()).toContain('Billing for a date range');
    await turn('billing', false);
    expect(headings()).not.toContain('Billing for a date range');
    expect(buttons()).toContain('Export everything…');
    expect(text()).toContain('Choose one of the two exports above.');
  });
});

describe('Settings', () => {
  it('has Sections after Business details, with one switch per section', async () => {
    await open('#/settings');
    const h2 = container.descendants().filter((el) => el.localName === 'h2').map(textOf);
    expect(h2.indexOf('Sections')).toBe(h2.indexOf('Business details') + 1);
    expect(text()).toContain('Hide the parts of PIToolkit you do not use. Nothing is deleted.');
    const switches = container.descendants().filter((el) => el.localName === 'input' && el.getAttribute('role') === 'switch');
    expect(switches).toHaveLength(8);
  });

  it('hides Billing’s defaults and Document templates while those are off, and keeps where new case folders go under Storage', async () => {
    await open('#/settings');
    expect(text()).toContain('Hourly rate');
    expect(text()).toContain('Next invoice number');
    expect(headings()).toContain('Document templates');
    await turn('billing', false);
    await turn('documents', false);
    expect(text()).not.toContain('Hourly rate');
    expect(text()).not.toContain('Flat service fee');
    expect(text()).not.toContain('Next invoice number');
    expect(text()).toContain('New case folders go in');
    expect(headings()).toContain('Storage');
    // Defaults holds only Billing's settings now, so it goes with Billing.
    expect(headings()).not.toContain('Defaults');
    expect(headings()).not.toContain('Document templates');
    await turn('billing', true);
    await turn('documents', true);
    expect(text()).toContain('Hourly rate');
    expect(headings()).toContain('Document templates');
  });
});
