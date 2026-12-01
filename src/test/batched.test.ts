// The reads that take one statement for a whole case, or a page of a list,
// give exactly what the reads they replace gave, on a made-up practice.

import { beforeAll, describe, expect, it } from 'vitest';

import { getInvoiceDetail, getInvoiceDetailsForCase, listInvoicePage, listInvoices, listUnbilledByCase } from '../features/billing/repo';
import { canBeDone } from '../features/calendar/logic';
import { listCalendarEvents } from '../features/calendar/repo';
import { listEvidence, listLinkedFiles, listLinkedFilesForCase } from '../features/evidence/repo';
import { listAttempts, listAttemptsForCase, listJobsForCase } from '../features/service/repo';
import { listEntries, listEntriesForCase, listSessions } from '../features/surveillance/repo';
import { getDb } from '../lib/db';
import { createPracticeDb, type Practice } from './practice';

let practice: Practice;
let busy: number;

beforeAll(async () => {
  practice = await createPracticeDb(40, { busyScale: 0.05 });
  busy = practice.facts.busyCaseId;
});

const ids = async (sql: string) => (await (await getDb()).select<{ id: number }>(sql)).map((row) => row.id);

describe('one read for a whole case', () => {
  it('surveillance entries, by session, in time order', async () => {
    const byCase = await listEntriesForCase(busy);
    const sessions = await listSessions(busy);
    expect(sessions.length).toBeGreaterThan(1);
    for (const session of sessions) expect(byCase.get(session.id) ?? []).toEqual(await listEntries(session.id));
    expect([...byCase.keys()].every((id) => sessions.some((s) => s.id === id))).toBe(true);
  });

  it('evidence files, by item, in the order linked', async () => {
    const byCase = await listLinkedFilesForCase(busy);
    const items = await listEvidence(busy);
    expect(items.length).toBeGreaterThan(1);
    for (const item of items) expect(byCase.get(item.id) ?? []).toEqual(await listLinkedFiles(item.id));
  });

  it('service attempts, by job, numbered as on the job screen', async () => {
    for (const caseId of await ids('SELECT DISTINCT case_id AS id FROM service_jobs ORDER BY case_id LIMIT 5')) {
      const byCase = await listAttemptsForCase(caseId);
      for (const job of await listJobsForCase(caseId)) expect(byCase.get(job.id) ?? []).toEqual(await listAttempts(job.id));
    }
  });

  it('invoice details, the same as each invoice read on its own', async () => {
    const byCase = await getInvoiceDetailsForCase(busy);
    const invoices = await listInvoices({ caseId: busy });
    expect(byCase.size).toBe(invoices.length);
    for (const invoice of invoices) expect(byCase.get(invoice.id)).toEqual(await getInvoiceDetail(invoice.id));
  });
});

describe('pages and totals', () => {
  it('the invoice page is the start of the full list, without the stored text', async () => {
    for (const status of ['all', 'paid', 'draft'] as const) {
      const all = await listInvoices({ status });
      const page = await listInvoicePage(status, 10);
      expect(page.total).toBe(all.length);
      expect(page.rows).toEqual(all.slice(0, 10).map(({ issuedText: _text, notes: _notes, ...rest }) => rest));
    }
  });

  it('work not invoiced adds up to the same as item by item', async () => {
    const db = await getDb();
    const rows = await listUnbilledByCase();
    expect(rows.length).toBeGreaterThan(3);
    for (const row of rows.slice(0, 5)) {
      const [time] = await db.select<{ cents: number; n: number }>(
        'SELECT COALESCE(SUM((minutes * rate_cents + 30) / 60), 0) AS cents, COUNT(*) AS n FROM time_entries WHERE case_id = $1 AND billable = 1 AND invoice_id IS NULL',
        [row.caseId],
      );
      const [expense] = await db.select<{ cents: number; n: number }>(
        'SELECT COALESCE(SUM(amount_cents), 0) AS cents, COUNT(*) AS n FROM expenses WHERE case_id = $1 AND billable = 1 AND invoice_id IS NULL',
        [row.caseId],
      );
      expect(row.timeCents).toBe(time.cents);
      expect(row.expenseCents).toBe(expense.cents);
      expect(row.itemCount).toBeGreaterThanOrEqual(time.n + expense.n);
    }
    const titles = rows.map((row) => row.caseTitle.toLowerCase());
    expect(titles).toEqual([...titles].sort());
  });

  it('calendar dates before a day: only deadlines and reminders not done, everything from that day on', async () => {
    const all = await listCalendarEvents('1970-01-01', '2026-12-31');
    const open = await listCalendarEvents('1970-01-01', '2026-12-31', { openOnlyBefore: '2026-11-01' });
    const expected = all.filter((event) => event.date >= '2026-11-01' || (event.done !== true && canBeDone(event.kind)));
    expect(open).toEqual(expected);
    expect(open.length).toBeLessThan(all.length);
  });
});
