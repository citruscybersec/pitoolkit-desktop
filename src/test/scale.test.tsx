// Guards for a practice with thousands of cases, cheap and never timed:
//
// 1. Each main screen sends the same number of statements whatever the
//    number of records: no screen reads one row at a time.
// 2. No list draws more than a page of rows, however long it is.
// 3. The query plans of the screens' main queries: a full scan of a large
//    table, or a temporary sort, only where one is expected and listed here.
//
// Each test opens the whole app in the small test DOM on a made-up practice
// from the same generator as `npm run records:large`, at two small sizes.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installTestDom, textOf, type TestElement, type TestWindow } from '../app/testDom';
import { setDbForTests } from '../lib/db';
import { setSectionsOffForTests } from '../lib/sections';
import { createPracticeDb, type CountedStatement, type Practice } from './practice';

const { App } = await import('../app/App');

let dom: ReturnType<typeof installTestDom>;
let win: TestWindow;
let container: TestElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function openApp() {
  win.setHash('#/today');
  await act(async () => root.render(<App />));
  await settle();
}

async function go(hash: string) {
  await act(async () => {
    win.setHash(hash);
  });
  await settle();
}

beforeEach(() => {
  dom = installTestDom();
  win = dom.win;
  // Today refreshes once a minute; the test window has no timers of its own.
  Object.assign(win, { setInterval: () => 0, clearInterval: () => {} });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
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

/** The screens a PI opens most, as routes on a given practice. */
function screens(practice: Practice): [string, string][] {
  const busy = practice.facts.busyCaseId;
  const invoice = Number(practice.raw.exec(`SELECT max(id) FROM invoices WHERE case_id = ${busy}`)[0].values[0][0]);
  return [
    ['Today', '#/today'],
    ['Cases', '#/cases'],
    ['Cases of one type and service', '#/cases?type=civil&service=service_of_process'],
    ['Cases of no type', '#/cases?type=not_set'],
    ['Contacts', '#/contacts'],
    ['Contacts of one category', '#/contacts?category=records_provider'],
    ['The most-linked contact', `#/contacts/${practice.facts.busyContactId}`],
    ['Service of process', '#/service'],
    ['Calendar', '#/calendar?date=2026-11-15&view=month'],
    ['Calendar by week', '#/calendar?date=2026-11-15&view=week'],
    ['Billing', '#/billing'],
    ['Export', '#/export'],
    ['An invoice of the busiest case', `#/billing/invoices/${invoice}`],
    ...['overview', 'people', 'emails', 'tasks', 'service', 'surveillance', 'evidence', 'billing', 'updates', 'documents'].map(
      (tab): [string, string] => [`The busiest case: ${tab}`, `#/cases/${busy}/${tab}`],
    ),
  ];
}

/** Opens each screen on a practice and counts what it sends and draws. */
async function measure(cases: number, busyScale: number) {
  const practice = await createPracticeDb(cases, { busyScale });
  await openApp();
  const out = new Map<string, { statements: number; rows: number }>();
  for (const [name, hash] of screens(practice)) {
    await go('#/settings/none');
    practice.take();
    await go(hash);
    const sent = practice.take();
    const rows = container.descendants().filter((el) => el.localName === 'tr' || el.localName === 'li').length;
    out.set(name, { statements: sent.length, rows });
    if (textOf(container).includes('could not be shown')) throw new Error(`${name} could not be shown.`);
    if (process.env.SCALE_REPORT) console.log(`${cases} cases: ${name}: ${sent.length} statements, ${rows} rows`);
  }
  await act(async () => root.unmount());
  root = createRoot(container as unknown as HTMLElement);
  return out;
}

describe('with more records', () => {
  it('each main screen sends the same number of statements, and draws no more than a page of rows', async () => {
    const small = await measure(15, 0.02);
    const large = await measure(60, 0.12);
    const problems: string[] = [];
    for (const [name, big] of large) {
      const few = small.get(name)!;
      if (big.statements !== few.statements) {
        problems.push(`${name}: ${few.statements} statements with fewer records, ${big.statements} with more`);
      }
      // A page of 100 rows a list, a few lists a screen, and the sidebar.
      if (big.rows > 260) problems.push(`${name}: draws ${big.rows} rows`);
    }
    expect(problems).toEqual([]);
    // The larger practice really has lists longer than a page.
    expect(large.get('The busiest case: billing')!.rows).toBeGreaterThan(100);
  }, 60_000);
});

describe('the calendar', () => {
  it('reads only the days on screen: six weeks at most for a month, seven days for a week', async () => {
    const practice = await createPracticeDb(60, { busyScale: 0.12 });
    await openApp();
    const spans = async (hash: string) => {
      await go('#/settings/none');
      practice.take();
      await go(hash);
      return practice
        .take()
        // Each calendar source reads one range, from and to as its first two values.
        .filter((statement) => /^\d{4}-\d{2}-\d{2}$/.test(String(statement.params?.[0])) && /^\d{4}-\d{2}-\d{2}$/.test(String(statement.params?.[1])))
        .map((statement) => {
          const [from, to] = statement.params as string[];
          return (Date.parse(`${to}T00:00Z`) - Date.parse(`${from}T00:00Z`)) / 86_400_000 + 1;
        });
    };
    const month = await spans('#/calendar?date=2026-11-15&view=month');
    const week = await spans('#/calendar?date=2026-11-15&view=week');
    expect(month.length).toBeGreaterThan(0);
    expect(week.length).toBe(month.length);
    expect(Math.max(...month)).toBeLessThanOrEqual(42);
    expect(week.every((days) => days === 7)).toBe(true);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Query plans

interface PlanRule {
  /** Tables the query may read in full: small ones, or ones waiting for an index (see each reason). */
  scans?: string[];
  /** Whether a temporary sort is expected, and why. */
  sort?: string;
}

/**
 * The main queries, found by a piece of their text, with what their plan may
 * contain. Anything else in the plan of a full scan of a table with more than
 * a handful of rows, or a temporary sort, fails the test.
 */
const PLAN_RULES: [string, PlanRule][] = [
  // Before the rules for the plain lists, which would match these too.
  // The case list of cases with no type: each case's type checked against the short list of types.
  ['c.case_type NOT IN (SELECT value FROM json_each(', { scans: ['cases', 'json_each'] }],
  // The case list filtered by a service: newest first by id, each case checked through case_services' key.
  ['EXISTS (SELECT 1 FROM case_services s WHERE s.case_id = c.id AND s.service =', { scans: ['cases'] }],
  // The contact list filtered by a category: in name order, each contact checked through contact_categories' key.
  ['EXISTS (SELECT 1 FROM contact_categories g WHERE g.contact_id = c.id AND g.category =', { scans: ['contacts'], sort: 'name ignoring case' }],
  // The case list: newest first by id, so no sort; the count reads the table, which is small per row.
  ['FROM cases c LEFT JOIN contacts k ON k.id = c.client_contact_id', { scans: ['cases'] }],
  ['SELECT COUNT(*) AS n FROM cases c', { scans: ['cases'] }],
  // The contact list in name order ignoring case: contacts_name_nocase. A search may still sort what it finds.
  ['FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id WHERE', { scans: ['contacts'], sort: 'name ignoring case' }],
  ['ORDER BY c.name COLLATE NOCASE, c.id LIMIT', {}],
  ['SELECT COUNT(*) AS n FROM contacts c', { scans: ['contacts'] }],
  // Invoices newest first: invoices_issued.
  ['FROM invoices i JOIN cases c ON c.id = i.case_id ORDER BY i.issue_date DESC', {}],
  ['SELECT COUNT(*) AS n FROM invoices i', { scans: ['invoices'] }],
  ["FROM invoices WHERE status = 'sent'", { scans: ['invoices'] }],
  // Work not invoiced: the unbilled items, grouped by case, then the cases by title.
  ['WITH items (case_id, time_cents', { scans: ['service_jobs'], sort: 'grouping and title order' }],
  // Today and the calendar: dates in a range, by the date indexes.
  ['FROM calendar_events WHERE event_date >= $1', { sort: 'time of day within a date' }],
  // The selected day's places, for its rundown: calendar_events_date.
  ["FROM calendar_events WHERE event_date = $1 AND location <> ''", {}],
  ["FROM cases\n     WHERE status <> 'closed' AND due_date IS NOT NULL", {}],
  ['FROM tasks t LEFT JOIN cases c ON c.id = t.case_id', {}],
  // Court dates in a range: service_jobs_court_date. (Before the rule below, which would match it too.)
  ['WHERE j.court_date IS NOT NULL AND j.court_date >= $1', {}],
  ['FROM service_jobs j JOIN cases c ON c.id = j.case_id', { scans: ['service_jobs'], sort: 'serve-by date' }],
  ['FROM client_updates u JOIN cases c ON c.id = u.case_id', {}],
  ['SELECT id, title FROM cases WHERE id IN (SELECT value FROM json_each($1))', { scans: ['json_each'] }],
  // A case's invoices with their typed lines: invoice_lines_invoice.
  ['FROM invoice_lines WHERE invoice_id IN (SELECT id FROM invoices WHERE case_id = $1)', { sort: 'line order' }],
  ['FROM invoice_lines WHERE invoice_id = $1', { sort: 'line order' }],
  // A contact's cases: cases_client and case_contacts_contact.
  ['WHERE client_contact_id = $1 OR id IN (SELECT case_id FROM case_contacts WHERE contact_id = $1)', { sort: 'newest first' }],
];

/** Tables that grow with the practice. A full scan of any other table is never a problem. */
const LARGE = new Set([
  'cases', 'contacts', 'case_contacts', 'tasks', 'case_emails', 'surveillance_sessions', 'surveillance_entries',
  'evidence', 'evidence_files', 'invoices', 'time_entries', 'expenses', 'invoice_lines', 'service_jobs',
  'service_attempts', 'client_updates', 'calendar_events', 'json_each', 'case_services', 'contact_categories',
  'service_job_fees',
]);

/**
 * A query for one case, invoice, session, job or contact: what it sorts is
 * that record's own rows, a few hundred at most, so a sort is no problem.
 */
function forOneRecord(sql: string): boolean {
  return /\b(?:\w+\.)?(?:case_id|invoice_id|session_id|job_id|evidence_id|contact_id|id)\s*=\s*\$1\b/.test(sql);
}

function planOf(practice: Practice, statement: CountedStatement): string[] {
  // Numbers as the desktop sends them; $N as SQLite's ?N.
  const sql = statement.sql.replace(/\$(\d+)/g, '?$1');
  const st = practice.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`);
  st.bind(statement.params as never);
  const details: string[] = [];
  while (st.step()) details.push(String(st.getAsObject().detail));
  st.free();
  return details;
}

describe('query plans', () => {
  it('read in full or sort only where expected', async () => {
    const practice = await createPracticeDb(60, { busyScale: 0.12 });
    await openApp();
    const seen = new Map<string, CountedStatement>();
    for (const [, hash] of screens(practice)) {
      await go(hash);
      for (const statement of practice.take()) if (/^\s*(SELECT|WITH)\b/i.test(statement.sql)) seen.set(statement.sql, statement);
    }
    const problems: string[] = [];
    const matched = new Set<string>();
    for (const statement of seen.values()) {
      const found = PLAN_RULES.find(([text]) => statement.sql.replace(/\s+/g, ' ').includes(text.replace(/\s+/g, ' ')));
      if (found) matched.add(found[0]);
      const rule = found?.[1] ?? {};
      for (const detail of planOf(practice, statement)) {
        const scan = /^SCAN (\w+)/.exec(detail);
        if (scan && LARGE.has(scan[1]) && !/USING (COVERING )?INDEX/.test(detail) && !(rule.scans ?? []).includes(scan[1])) {
          problems.push(`reads all of ${scan[1]}: ${statement.sql.replace(/\s+/g, ' ').slice(0, 160)}`);
        }
        if (/USE TEMP B-TREE/.test(detail) && rule.sort === undefined && !forOneRecord(statement.sql)) {
          problems.push(`sorts in a temporary table: ${statement.sql.replace(/\s+/g, ' ').slice(0, 160)}`);
        }
      }
    }
    expect(problems).toEqual([]);
    // Every rule still names a query the screens send, so none goes stale unnoticed.
    expect(PLAN_RULES.map(([text]) => text).filter((text) => !matched.has(text))).toEqual([]);
  }, 60_000);
});
