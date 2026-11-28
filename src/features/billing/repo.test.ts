import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it } from 'vitest';

import { DbError, setDbForTests, type Db } from '../../lib/db';
import { migrations } from '../../lib/memoryDb';
import { INVOICE_NEXT_NUMBER, INVOICE_PREFIX, getSetting, setSetting } from '../../lib/settings';
import { createCase, updateCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import { timeAmountCents } from './amounts';
import {
  addInvoiceLine,
  attachItems,
  createExpense,
  createInvoice,
  createTimeEntry,
  deleteDraftInvoice,
  deleteExpense,
  deleteTimeEntry,
  getCaseBillingTotals,
  getInvoice,
  getInvoiceDetail,
  getOutstandingTotal,
  getExpense,
  getTimeEntry,
  isLocked,
  loadInvoiceText,
  listExpenses,
  listInvoices,
  listMatchingTimeEntries,
  listServiceFees,
  listTimeEntries,
  listUnbilledByCase,
  markInvoicePaid,
  markInvoiceSent,
  removeInvoiceLine,
  releaseVoidedInvoiceItems,
  removeItemFromDraft,
  updateExpense,
  updateInvoiceDetails,
  updateTimeEntry,
  voidInvoice,
  type TimeEntryInput,
} from './repo';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

async function newCase(title = 'Harlow v. Brennan Logistics'): Promise<number> {
  return (await createCase({ title, client: 'Marlow & Pierce LLP', folderPath: `C:\\Cases\\${title}` })).id;
}

/** Service jobs belong to another feature; tests insert them directly. */
async function addServiceJob(caseId: number, feeCents: number, status = 'served', recipient = 'Martin Okafor'): Promise<number> {
  const result = await db.execute(
    'INSERT INTO service_jobs (case_id, recipient_name, status, fee_cents) VALUES ($1, $2, $3, $4)',
    [caseId, recipient, status, feeCents],
  );
  return result.lastInsertId;
}

const time = (minutes: number, rateCents: number, extra: Partial<TimeEntryInput> = {}): TimeEntryInput => ({
  workDate: '2026-11-20',
  minutes,
  description: 'Surveillance at the subject’s home',
  rateCents,
  billable: true,
  ...extra,
});

const expense = (amountCents: number, billable = true) => ({
  expenseDate: '2026-11-21',
  description: 'Parking',
  amountCents,
  billable,
});

const none = { timeIds: [], expenseIds: [], serviceJobIds: [] };

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const rows = await db.select<{ n: number }>(sql, params);
  return rows[0].n;
}

/** Makes every statement matching `pattern` fail, as a database that lost its disk would. */
function failWhen(pattern: RegExp) {
  const real = db;
  setDbForTests({
    select: (sql, params) => real.select(sql, params),
    execute: async (sql, params) => {
      if (pattern.test(sql)) throw new DbError('disk I/O error');
      return real.execute(sql, params);
    },
  });
  return () => setDbForTests(real);
}

describe('time entries', () => {
  it('saves whole minutes and works out the amount from minutes and rate', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(195, 8500));
    expect(entry).toMatchObject({ minutes: 195, rateCents: 8500, amountCents: 27625, billable: true, invoiceId: null });
    expect(await listTimeEntries(caseId)).toHaveLength(1);
  });

  it('accepts a rate of zero and charges nothing for it', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(120, 0));
    expect(entry.amountCents).toBe(0);
    expect((await getCaseBillingTotals(caseId)).unbilledMinutes).toBe(120);
  });

  it('refuses a zero, fractional or absurd duration, an absurd rate, a bad date and a blank description', async () => {
    const caseId = await newCase();
    await expect(createTimeEntry(caseId, time(0, 8500))).rejects.toThrow(/at least one minute/);
    await expect(createTimeEntry(caseId, time(1.5, 8500))).rejects.toThrow(/at least one minute/);
    await expect(createTimeEntry(caseId, time(1441, 8500))).rejects.toThrow(/at most 24 hours/);
    await expect(createTimeEntry(caseId, time(60, 1_000_001))).rejects.toThrow(/more than \$10,000\.00/);
    await expect(createTimeEntry(caseId, time(60, -1))).rejects.toThrow(/hourly rate/);
    await expect(createTimeEntry(caseId, time(60, 85.5))).rejects.toThrow(/hourly rate/);
    await expect(createTimeEntry(caseId, time(60, 8500, { workDate: '2026-02-30' }))).rejects.toThrow(/not a real date/);
    await expect(createTimeEntry(caseId, time(60, 8500, { description: '   ' }))).rejects.toThrow(/description/);
    await expect(createTimeEntry(caseId, time(60, 8500, { description: 'x'.repeat(501) }))).rejects.toThrow(/too long/);
    expect(await count('SELECT COUNT(*) AS n FROM time_entries')).toBe(0);
  });

  it('says so when the case is gone', async () => {
    await expect(createTimeEntry(9999, time(60, 8500))).rejects.toThrow(/case no longer exists/);
  });

  it('edits and deletes an unbilled entry', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const edited = await updateTimeEntry(entry.id, time(90, 9000, { billable: false, description: 'Records search' }));
    expect(edited).toMatchObject({ minutes: 90, rateCents: 9000, amountCents: 13500, billable: false, description: 'Records search' });
    await deleteTimeEntry(entry.id);
    expect(await getTimeEntry(entry.id)).toBeNull();
    // Deleting it again does nothing; editing it says it is gone.
    await deleteTimeEntry(entry.id);
    await expect(updateTimeEntry(entry.id, time(60, 8500))).rejects.toThrow(/no longer exists/);
  });

  it('finds the case’s entries on the same date with the same length, and no others', async () => {
    const caseId = await newCase();
    const other = await newCase('Okafor background check');
    const first = await createTimeEntry(caseId, time(225, 8500, { workDate: '2026-11-20', description: 'Surveillance, 6:30 AM to 10:15 AM' }));
    const second = await createTimeEntry(caseId, time(225, 0, { workDate: '2026-11-20', description: 'Something else', billable: false }));
    await createTimeEntry(caseId, time(224, 8500, { workDate: '2026-11-20' }));
    await createTimeEntry(caseId, time(225, 8500, { workDate: '2026-11-21' }));
    await createTimeEntry(other, time(225, 8500, { workDate: '2026-11-20' }));
    const found = await listMatchingTimeEntries(caseId, '2026-11-20', 225);
    expect(found.map((entry) => entry.id)).toEqual([first.id, second.id]);
    expect(found[0]).toMatchObject({ description: 'Surveillance, 6:30 AM to 10:15 AM', amountCents: 31875 });
    expect(await listMatchingTimeEntries(caseId, '2026-11-22', 225)).toEqual([]);
    // Half-typed values in the dialog match nothing, rather than failing.
    expect(await listMatchingTimeEntries(caseId, '', 225)).toEqual([]);
    expect(await listMatchingTimeEntries(caseId, '2026-11-20', Number.NaN)).toEqual([]);
  });

  it('works out each amount in the database exactly as on screen, half cents included', async () => {
    const caseId = await newCase();
    const cases: [number, number][] = [];
    for (const rate of [1, 29, 30, 31, 90, 150, 8333, 8501, 12_345]) {
      for (const minutes of [1, 7, 13, 20, 59, 61, 1439]) cases.push([minutes, rate]);
    }
    for (const [minutes, rate] of cases) await createTimeEntry(caseId, time(minutes, rate));
    const rows = await db.select<{ minutes: number; rate: number; amount: number }>(
      'SELECT minutes, rate_cents AS rate, (minutes * rate_cents + 30) / 60 AS amount FROM time_entries',
    );
    for (const row of rows) expect(row.amount).toBe(timeAmountCents(row.minutes, row.rate));
    const expected = cases.reduce((sum, [minutes, rate]) => sum + timeAmountCents(minutes, rate), 0);
    expect((await getCaseBillingTotals(caseId)).unbilledTimeCents).toBe(expected);
  });
});

describe('expenses', () => {
  it('saves, edits and deletes', async () => {
    const caseId = await newCase();
    const saved = await createExpense(caseId, expense(1250));
    expect(saved).toMatchObject({ amountCents: 1250, billable: true, description: 'Parking' });
    const edited = await updateExpense(saved.id, { ...expense(1300, false), description: 'Copies' });
    expect(edited).toMatchObject({ amountCents: 1300, billable: false, description: 'Copies' });
    await deleteExpense(saved.id);
    expect(await listExpenses(caseId)).toEqual([]);
  });

  it('refuses a zero, fractional or absurd amount', async () => {
    const caseId = await newCase();
    await expect(createExpense(caseId, expense(0))).rejects.toThrow(/more than zero/);
    await expect(createExpense(caseId, expense(12.5))).rejects.toThrow(/more than zero/);
    await expect(createExpense(caseId, expense(100_000_001))).rejects.toThrow(/more than \$1,000,000\.00/);
  });
});

describe('service fees', () => {
  it('lists only jobs with a fee and never bills a cancelled one', async () => {
    const caseId = await newCase();
    await addServiceJob(caseId, 0, 'open', 'No fee');
    const served = await addServiceJob(caseId, 7500, 'served');
    const cancelled = await addServiceJob(caseId, 7500, 'cancelled', 'Cancelled job');
    const fees = await listServiceFees(caseId);
    expect(fees.map((fee) => fee.id)).toEqual([served, cancelled]);
    expect((await getCaseBillingTotals(caseId)).unbilledServiceCents).toBe(7500);

    const created = await createInvoice(caseId, { ...none, serviceJobIds: [served, cancelled] });
    expect(created.added).toBe(1);
    expect(created.notAdded).toEqual([expect.objectContaining({ id: cancelled, reason: expect.stringMatching(/cancelled/) })]);
  });

  it('writes nothing to a service job but its invoice', async () => {
    const caseId = await newCase();
    const job = await addServiceJob(caseId, 7500);
    const before = await db.select<Record<string, unknown>>('SELECT * FROM service_jobs WHERE id = $1', [job]);
    const { invoiceId } = await createInvoice(caseId, { ...none, serviceJobIds: [job] });
    await markInvoiceSent(invoiceId);
    await markInvoicePaid(invoiceId, '2099-01-01');
    const after = await db.select<Record<string, unknown>>('SELECT * FROM service_jobs WHERE id = $1', [job]);
    expect(after[0]).toEqual({ ...before[0], invoice_id: invoiceId });
  });
});

describe('invoice numbers', () => {
  it('starts at INV-1001 and advances the setting after the invoice exists', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const first = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    expect(first.number).toBe('INV-1001');
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('1002');
  });

  it('uses the prefix and next number from settings', async () => {
    await setSetting(INVOICE_PREFIX, 'NG-');
    await setSetting(INVOICE_NEXT_NUMBER, '42');
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    expect((await createInvoice(caseId, { ...none, timeIds: [entry.id] })).number).toBe('NG-42');
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('43');
  });

  it('moves past numbers already used and tries again', async () => {
    const caseId = await newCase();
    for (const number of ['INV-1001', 'INV-1002']) {
      await db.execute(`INSERT INTO invoices (case_id, number, issue_date, status) VALUES ($1, $2, '2026-01-01', 'void')`, [
        caseId,
        number,
      ]);
    }
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const created = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    expect(created.number).toBe('INV-1003');
    expect(created.added).toBe(1);
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('1004');
  });

  it('keeps the invoice when the setting cannot be advanced, and the next invoice skips the used number', async () => {
    const caseId = await newCase();
    const [a, b] = [await createTimeEntry(caseId, time(60, 8500)), await createTimeEntry(caseId, time(30, 8500))];
    const restore = failWhen(/INSERT INTO settings/);
    const first = await createInvoice(caseId, { ...none, timeIds: [a.id] });
    restore();
    expect(first).toMatchObject({ number: 'INV-1001', added: 1, problem: null });
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBeNull();
    const second = await createInvoice(caseId, { ...none, timeIds: [b.id] });
    expect(second.number).toBe('INV-1002');
  });

  it('refuses a number another invoice uses when a draft is edited', async () => {
    const caseId = await newCase();
    const [a, b] = [await createTimeEntry(caseId, time(60, 8500)), await createTimeEntry(caseId, time(30, 8500))];
    await createInvoice(caseId, { ...none, timeIds: [a.id] });
    const second = await createInvoice(caseId, { ...none, timeIds: [b.id] });
    const invoice = (await getInvoice(second.invoiceId))!;
    await expect(
      updateInvoiceDetails(invoice.id, { ...invoice, number: 'INV-1001', billToName: 'Marlow & Pierce LLP' }),
    ).rejects.toThrow(/already uses the number INV-1001/);
  });
});

describe('creating an invoice', () => {
  it('attaches only the ticked, billable items of the case, and defaults the bill-to to the case client', async () => {
    const client = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation', isClient: true });
    const caseId = await newCase();
    await updateCase(caseId, { clientContactId: client.id });
    const otherCase = await newCase('Okafor background check');
    const ticked = await createTimeEntry(caseId, time(60, 8500));
    const unticked = await createTimeEntry(caseId, time(30, 8500));
    const notBillable = await createTimeEntry(caseId, time(30, 8500, { billable: false }));
    const elsewhere = await createTimeEntry(otherCase, time(30, 8500));
    const cost = await createExpense(caseId, expense(1200));

    const created = await createInvoice(caseId, {
      timeIds: [ticked.id, notBillable.id, elsewhere.id, ticked.id],
      expenseIds: [cost.id],
      serviceJobIds: [],
    });
    expect(created.added).toBe(2);
    expect(created.problem).toBeNull();
    expect(created.notAdded.map((item) => item.reason)).toEqual([
      expect.stringMatching(/not billable/),
      expect.stringMatching(/another case/),
    ]);
    const detail = (await getInvoiceDetail(created.invoiceId))!;
    expect(detail.invoice).toMatchObject({ status: 'draft', billToContactId: client.id, billToName: 'Marlow & Pierce LLP' });
    expect(detail.time.map((entry) => entry.id)).toEqual([ticked.id]);
    expect(detail.expenses.map((item) => item.id)).toEqual([cost.id]);
    expect(detail.invoice.totalCents).toBe(8500 + 1200);
    expect((await getTimeEntry(unticked.id))!.invoiceId).toBeNull();
  });

  it('puts an item on one invoice only and reports one taken by another invoice first', async () => {
    const caseId = await newCase();
    const shared = await createTimeEntry(caseId, time(60, 8500));
    const other = await createTimeEntry(caseId, time(30, 8500));
    const first = await createInvoice(caseId, { ...none, timeIds: [shared.id] });
    const second = await createInvoice(caseId, { ...none, timeIds: [shared.id, other.id] });
    expect(second.added).toBe(1);
    expect(second.notAdded).toEqual([
      { kind: 'time', id: shared.id, reason: expect.stringMatching(/already on invoice INV-1001/) },
    ]);
    expect((await getTimeEntry(shared.id))!.invoiceId).toBe(first.invoiceId);

    // Adding it to the second draft directly is refused the same way.
    const report = await attachItems(second.invoiceId, { ...none, timeIds: [shared.id] });
    expect(report.added).toBe(0);
    expect(report.notAdded[0].reason).toMatch(/already on invoice INV-1001/);
    expect((await getTimeEntry(shared.id))!.invoiceId).toBe(first.invoiceId);
  });

  it('creates nothing when every chosen item has been taken', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    await expect(createInvoice(caseId, { ...none, timeIds: [entry.id] })).rejects.toThrow(
      /No invoice was created.*already on invoice INV-1001/,
    );
    expect(await count('SELECT COUNT(*) AS n FROM invoices')).toBe(1);
    await expect(createInvoice(caseId, none)).rejects.toThrow(/Tick at least one/);
  });

  it('saves nothing when the draft itself cannot be inserted', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const restore = failWhen(/INSERT INTO invoices/);
    await expect(createInvoice(caseId, { ...none, timeIds: [entry.id] })).rejects.toThrow(/Nothing was saved\. disk I\/O error/);
    restore();
    expect(await count('SELECT COUNT(*) AS n FROM invoices')).toBe(0);
    expect((await getTimeEntry(entry.id))!.invoiceId).toBeNull();
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBeNull();
  });

  it('keeps a usable draft when a later step fails, says what was done, and can be finished or deleted', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const cost = await createExpense(caseId, expense(1200));
    const job = await addServiceJob(caseId, 7500);
    const selection = { timeIds: [entry.id], expenseIds: [cost.id], serviceJobIds: [job] };

    const restore = failWhen(/UPDATE expenses SET invoice_id/);
    const created = await createInvoice(caseId, selection);
    restore();

    expect(created.number).toBe('INV-1001');
    expect(created.added).toBe(1);
    expect(created.problem).toMatch(/Draft invoice INV-1001 was created with the chosen time entries, but the expenses and service fees could not be added: disk I\/O error\./);
    expect(created.problem).toMatch(/Add items.*or delete the draft/);

    // What is left: a draft holding the time, with the expense and service fee still unbilled.
    const detail = (await getInvoiceDetail(created.invoiceId))!;
    expect(detail.invoice.status).toBe('draft');
    expect(detail.time.map((item) => item.id)).toEqual([entry.id]);
    expect(detail.expenses).toEqual([]);
    expect(detail.serviceFees).toEqual([]);
    expect(detail.invoice.totalCents).toBe(8500);
    expect(await getCaseBillingTotals(caseId)).toMatchObject({ unbilledExpenseCents: 1200, unbilledServiceCents: 7500, draftCents: 8500 });

    // Finishing it adds the rest.
    const finished = await attachItems(created.invoiceId, { ...none, expenseIds: [cost.id], serviceJobIds: [job] });
    expect(finished).toEqual({ added: 2, notAdded: [], problem: null });
    expect((await getInvoiceDetail(created.invoiceId))!.invoice.totalCents).toBe(8500 + 1200 + 7500);

    // Or deleting it puts everything back.
    await deleteDraftInvoice(created.invoiceId);
    expect(await getCaseBillingTotals(caseId)).toMatchObject({
      unbilledTimeCents: 8500,
      unbilledExpenseCents: 1200,
      unbilledServiceCents: 7500,
      draftCents: 0,
    });
  });
});

describe('invoice totals', () => {
  it('adds line amounts, including a discount, and stores exactly that when sent', async () => {
    const caseId = await newCase();
    const a = await createTimeEntry(caseId, time(195, 8500)); // $276.25
    const b = await createTimeEntry(caseId, time(20, 8501)); // 2833.67 → $28.34
    const cost = await createExpense(caseId, expense(1200));
    const job = await addServiceJob(caseId, 7500);
    const { invoiceId } = await createInvoice(caseId, { timeIds: [a.id, b.id], expenseIds: [cost.id], serviceJobIds: [job] });
    await addInvoiceLine(invoiceId, { description: 'Courtesy discount', amountCents: -2500 });
    await addInvoiceLine(invoiceId, { description: 'Rush fee', amountCents: 5000 });

    const expected = 27625 + 2834 + 1200 + 7500 - 2500 + 5000;
    const draft = (await getInvoiceDetail(invoiceId))!;
    expect(draft.lines.map((line) => line.description)).toEqual(['Courtesy discount', 'Rush fee']);
    expect(draft.itemsTotalCents).toBe(expected);
    expect(draft.invoice.totalCents).toBe(expected);
    expect((await listInvoices({ caseId }))[0].totalCents).toBe(expected);

    const sent = await markInvoiceSent(invoiceId);
    expect(sent).toMatchObject({ status: 'sent', totalCents: expected });
    const stored = await db.select<{ total: number }>('SELECT total_cents AS total FROM invoices WHERE id = $1', [invoiceId]);
    expect(stored[0].total).toBe(expected);
  });

  it('sums the rounded amount of each line, not the hours added up first', async () => {
    const caseId = await newCase();
    const ids: number[] = [];
    // Three 20-minute entries at $85.01: each is $28.34 (2833.67 rounded), so $85.02 in all,
    // where one hour at $85.01 would be $85.01.
    for (let n = 0; n < 3; n += 1) ids.push((await createTimeEntry(caseId, time(20, 8501))).id);
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: ids });
    expect((await getInvoiceDetail(invoiceId))!.invoice.totalCents).toBe(8502);
    expect((await markInvoiceSent(invoiceId)).totalCents).toBe(8502);
  });

  it('refuses a zero line, and a sent invoice with nothing on it, below zero or with no bill-to', async () => {
    const caseId = (await createCase({ title: 'No client yet', folderPath: 'C:\\Cases\\No client yet' })).id;
    const entry = await createTimeEntry(caseId, time(60, 1000));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    await expect(addInvoiceLine(invoiceId, { description: 'Nothing', amountCents: 0 })).rejects.toThrow(/minus sign/);
    await addInvoiceLine(invoiceId, { description: 'Courtesy discount', amountCents: -2500 });
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/below zero/);
    await addInvoiceLine(invoiceId, { description: 'Rush fee', amountCents: 2000 });
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/Enter who the invoice is for/);

    await removeItemFromDraft(invoiceId, 'time', entry.id);
    for (const line of (await getInvoiceDetail(invoiceId))!.lines) await removeInvoiceLine(invoiceId, line.id);
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/nothing on it/);
  });

  it('keeps the stored total of a sent invoice when a service fee changes elsewhere, and flags the difference', async () => {
    const caseId = await newCase();
    const job = await addServiceJob(caseId, 7500);
    const { invoiceId } = await createInvoice(caseId, { ...none, serviceJobIds: [job] });
    await markInvoiceSent(invoiceId);
    await db.execute('UPDATE service_jobs SET fee_cents = 9000 WHERE id = $1', [job]);
    const detail = (await getInvoiceDetail(invoiceId))!;
    expect(detail.invoice.totalCents).toBe(7500);
    expect(detail.itemsTotalCents).toBe(9000);
    expect(detail.itemsDisagree).toBe(true);
  });
});

describe('deleting a draft', () => {
  it('returns every item to unbilled and removes its typed lines', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const cost = await createExpense(caseId, expense(1200));
    const job = await addServiceJob(caseId, 7500);
    const { invoiceId } = await createInvoice(caseId, { timeIds: [entry.id], expenseIds: [cost.id], serviceJobIds: [job] });
    await addInvoiceLine(invoiceId, { description: 'Courtesy discount', amountCents: -1000 });
    expect(await listUnbilledByCase()).toEqual([]);

    await deleteDraftInvoice(invoiceId);
    expect(await getInvoice(invoiceId)).toBeNull();
    expect(await count('SELECT COUNT(*) AS n FROM invoice_lines')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM time_entries WHERE invoice_id IS NOT NULL')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM expenses WHERE invoice_id IS NOT NULL')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM service_jobs WHERE invoice_id IS NOT NULL')).toBe(0);
    expect(await listUnbilledByCase()).toEqual([
      expect.objectContaining({ caseId, timeCents: 8500, expenseCents: 1200, serviceCents: 7500, totalCents: 17200, itemCount: 3 }),
    ]);
    // Deleting it again does nothing.
    await deleteDraftInvoice(invoiceId);
  });

  it('is refused for a sent invoice', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    await markInvoiceSent(invoiceId);
    await expect(deleteDraftInvoice(invoiceId)).rejects.toThrow(/cannot be deleted\. Void it instead/);
    expect((await getTimeEntry(entry.id))!.invoiceId).toBe(invoiceId);
  });

  it('puts back an item removed from a draft', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const other = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id, other.id] });
    await removeItemFromDraft(invoiceId, 'time', entry.id);
    expect((await getTimeEntry(entry.id))!.invoiceId).toBeNull();
    expect((await getInvoiceDetail(invoiceId))!.invoice.totalCents).toBe(8500);
  });
});

describe('sent, paid and void', () => {
  async function sentInvoice() {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const cost = await createExpense(caseId, expense(1200));
    const spare = await createTimeEntry(caseId, time(30, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id], expenseIds: [cost.id] });
    await addInvoiceLine(invoiceId, { description: 'Courtesy discount', amountCents: -500 });
    await markInvoiceSent(invoiceId);
    return { caseId, invoiceId, entry, cost, spare };
  }

  it('freezes a sent invoice: no detail, line or item can change', async () => {
    const { invoiceId, entry, spare } = await sentInvoice();
    const invoice = (await getInvoice(invoiceId))!;
    const line = (await getInvoiceDetail(invoiceId))!.lines[0];
    const locked = /marked as sent, so it can no longer be changed/;
    await expect(updateInvoiceDetails(invoiceId, { ...invoice, notes: 'Changed' })).rejects.toThrow(locked);
    await expect(addInvoiceLine(invoiceId, { description: 'More', amountCents: 100 })).rejects.toThrow(locked);
    await expect(removeInvoiceLine(invoiceId, line.id)).rejects.toThrow(locked);
    await expect(removeItemFromDraft(invoiceId, 'time', entry.id)).rejects.toThrow(locked);
    await expect(attachItems(invoiceId, { ...none, timeIds: [spare.id] })).rejects.toThrow(locked);
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(locked);

    const after = (await getInvoiceDetail(invoiceId))!;
    expect(after.invoice).toEqual(invoice);
    expect(after.lines).toHaveLength(1);
    expect(after.time.map((item) => item.id)).toEqual([entry.id]);
    expect((await getTimeEntry(spare.id))!.invoiceId).toBeNull();
  });

  it('records the payment date only for a sent invoice, not before its date', async () => {
    const { invoiceId } = await sentInvoice();
    const invoice = (await getInvoice(invoiceId))!;
    await expect(markInvoicePaid(invoiceId, '2000-01-01')).rejects.toThrow(/before the invoice date/);
    await expect(markInvoicePaid(invoiceId, 'soon')).rejects.toThrow(/not a real date/);
    const paid = await markInvoicePaid(invoiceId, invoice.issueDate);
    expect(paid).toMatchObject({ status: 'paid', paidAt: invoice.issueDate, totalCents: 8500 + 1200 - 500 });
    await expect(markInvoicePaid(invoiceId, invoice.issueDate)).rejects.toThrow(/already marked as paid/);
    await expect(voidInvoice(invoiceId, 'keep')).rejects.toThrow(/paid, so it cannot be voided/);
  });

  it('voids only a sent invoice, keeping its items and total as a record', async () => {
    const { invoiceId, entry } = await sentInvoice();
    const { invoice: voided } = await voidInvoice(invoiceId, 'keep');
    expect(voided).toMatchObject({ status: 'void', totalCents: 9200 });
    expect((await getTimeEntry(entry.id))!.invoiceId).toBe(invoiceId);
    await expect(markInvoicePaid(invoiceId, '2099-01-01')).rejects.toThrow(/already marked as void/);
    await expect(deleteDraftInvoice(invoiceId)).rejects.toThrow(/void, so it cannot be deleted\.$/);
  });

  it('cannot pay or void a draft', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    await expect(markInvoicePaid(invoiceId, '2099-01-01')).rejects.toThrow(/Mark the invoice as sent before/);
    await expect(voidInvoice(invoiceId, 'keep')).rejects.toThrow(/Delete it instead/);
  });

  it('refuses to send a draft holding a service fee whose job was cancelled', async () => {
    const caseId = await newCase();
    const job = await addServiceJob(caseId, 7500, 'open');
    const { invoiceId } = await createInvoice(caseId, { ...none, serviceJobIds: [job] });
    await db.execute(`UPDATE service_jobs SET status = 'cancelled' WHERE id = $1`, [job]);
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/Martin Okafor was cancelled/);
  });
});

describe('locks on items', () => {
  it('refuses to edit or delete an item on a sent, paid or void invoice, and says why', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const cost = await createExpense(caseId, expense(1200));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id], expenseIds: [cost.id] });
    await markInvoiceSent(invoiceId);

    const locked = /on invoice INV-1001, which is marked as sent\. It cannot be changed or deleted/;
    await expect(updateTimeEntry(entry.id, time(120, 8500))).rejects.toThrow(locked);
    await expect(deleteTimeEntry(entry.id)).rejects.toThrow(locked);
    await expect(updateExpense(cost.id, expense(5000))).rejects.toThrow(locked);
    await expect(deleteExpense(cost.id)).rejects.toThrow(locked);

    await markInvoicePaid(invoiceId, '2099-01-01');
    await expect(deleteTimeEntry(entry.id)).rejects.toThrow(/marked as paid/);
    expect(await getTimeEntry(entry.id)).toMatchObject({ minutes: 60, amountCents: 8500 });
    expect((await listExpenses(caseId))[0].amountCents).toBe(1200);
  });

  it('lets an item on a draft be edited, which changes the draft total, but not made unbillable', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    await updateTimeEntry(entry.id, time(120, 8500));
    expect((await getInvoiceDetail(invoiceId))!.invoice.totalCents).toBe(17000);
    await expect(updateTimeEntry(entry.id, time(120, 8500, { billable: false }))).rejects.toThrow(
      /draft invoice INV-1001\. Remove it from the invoice/,
    );
    await deleteTimeEntry(entry.id);
    expect((await getInvoiceDetail(invoiceId))!.invoice.totalCents).toBe(0);
  });
});

describe('an invoice deleted while its screen is open', () => {
  it('says the invoice no longer exists for every change', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    const invoice = (await getInvoice(invoiceId))!;
    await deleteDraftInvoice(invoiceId);

    const gone = /no longer exists/;
    expect(await getInvoiceDetail(invoiceId)).toBeNull();
    await expect(updateInvoiceDetails(invoiceId, { ...invoice, billToName: 'Someone' })).rejects.toThrow(gone);
    await expect(addInvoiceLine(invoiceId, { description: 'Discount', amountCents: -100 })).rejects.toThrow(gone);
    await expect(removeInvoiceLine(invoiceId, 1)).rejects.toThrow(gone);
    await expect(removeItemFromDraft(invoiceId, 'time', entry.id)).rejects.toThrow(gone);
    await expect(attachItems(invoiceId, { ...none, timeIds: [entry.id] })).rejects.toThrow(gone);
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(gone);
    await expect(markInvoicePaid(invoiceId, '2099-01-01')).rejects.toThrow(gone);
    await expect(voidInvoice(invoiceId, 'keep')).rejects.toThrow(gone);
    expect((await getTimeEntry(entry.id))!.invoiceId).toBeNull();
  });
});

describe('draft details', () => {
  it('saves the details and checks the dates', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    const base = { number: 'INV-1001', issueDate: '2026-11-27', dueDate: null, billToContactId: null, billToName: 'Dana Whitfield', notes: '' };
    await expect(updateInvoiceDetails(invoiceId, { ...base, dueDate: '2026-11-01' })).rejects.toThrow(/due date is before/);
    await expect(updateInvoiceDetails(invoiceId, { ...base, billToName: ' ' })).rejects.toThrow(/who the invoice is for/);
    await expect(updateInvoiceDetails(invoiceId, { ...base, number: '' })).rejects.toThrow(/invoice number/);
    const saved = await updateInvoiceDetails(invoiceId, { ...base, number: ' INV-2000 ', dueDate: '2026-12-27', notes: 'Thank you.' });
    expect(saved).toMatchObject({ number: 'INV-2000', issueDate: '2026-11-27', dueDate: '2026-12-27', billToName: 'Dana Whitfield', notes: 'Thank you.' });
  });
});

describe('totals across cases', () => {
  it('adds up the outstanding total from sent invoices only', async () => {
    const caseId = await newCase();
    const entries = [];
    for (const minutes of [60, 120, 180, 240]) entries.push(await createTimeEntry(caseId, time(minutes, 6000)));
    const invoices = [];
    for (const entry of entries) invoices.push((await createInvoice(caseId, { ...none, timeIds: [entry.id] })).invoiceId);
    // 1: stays a draft. 2: sent. 3: sent then paid. 4: sent then void.
    for (const id of invoices.slice(1)) await markInvoiceSent(id);
    await markInvoicePaid(invoices[2], '2099-01-01');
    await voidInvoice(invoices[3], 'keep');

    expect(await getOutstandingTotal()).toEqual({ cents: 12000, count: 1 });
    expect(await getCaseBillingTotals(caseId)).toMatchObject({
      draftCents: 6000,
      invoicedCents: 12000 + 18000,
      outstandingCents: 12000,
    });
    expect((await listInvoices({ status: 'sent' })).map((invoice) => invoice.id)).toEqual([invoices[1]]);
    expect(await listInvoices({ status: 'all' })).toHaveLength(4);
  });

  it('lists only cases with unbilled billable items, including time at a rate of zero', async () => {
    const a = await newCase('Alpha');
    const b = await newCase('Bravo');
    await newCase('Charlie');
    await createTimeEntry(a, time(60, 0));
    await createExpense(b, expense(1500));
    await createExpense(b, expense(900, false));
    expect(await listUnbilledByCase()).toEqual([
      { caseId: a, caseTitle: 'Alpha', timeCents: 0, expenseCents: 0, serviceCents: 0, totalCents: 0, itemCount: 1 },
      { caseId: b, caseTitle: 'Bravo', timeCents: 0, expenseCents: 1500, serviceCents: 0, totalCents: 1500, itemCount: 1 },
    ]);
  });
});

describe('the text stored when an invoice is sent', () => {
  /** Lets `before` run against the real database just before the first statement matching `pattern`. */
  function interceptOnce(pattern: RegExp, before: (real: Db) => Promise<void>) {
    const real = db;
    let done = false;
    setDbForTests({
      select: (sql, params) => real.select(sql, params),
      execute: async (sql, params) => {
        if (!done && pattern.test(sql)) {
          done = true;
          await before(real);
        }
        return real.execute(sql, params);
      },
    });
    return () => setDbForTests(real);
  }

  it('is not stored, and the invoice stays a draft, if an item changed after the text was built', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });
    const restore = interceptOnce(/SET status = 'sent'/, async (real) => {
      await real.execute('UPDATE time_entries SET minutes = 120 WHERE id = $1', [entry.id]);
    });
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/changed while it was being marked as sent.*try again/);
    restore();
    const [row] = await db.select<{ status: string; issuedText: string; totalCents: number }>(
      'SELECT status, issued_text AS issuedText, total_cents AS totalCents FROM invoices WHERE id = $1',
      [invoiceId],
    );
    expect(row).toEqual({ status: 'draft', issuedText: '', totalCents: 0 });

    // Trying again sends it, with text and total that agree.
    const sent = await markInvoiceSent(invoiceId);
    expect(sent.totalCents).toBe(17000);
    expect(sent.issuedText).toContain('Total: $170.00');
  });

  it('is not stored if an item was swapped for one of the same amount, or the bill-to changed, in between', async () => {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const twin = await createTimeEntry(caseId, time(60, 8500, { description: 'A different job' }));
    const { invoiceId } = await createInvoice(caseId, { ...none, timeIds: [entry.id] });

    let restore = interceptOnce(/SET status = 'sent'/, async (real) => {
      await real.execute('UPDATE time_entries SET invoice_id = $1 WHERE id = $2', [invoiceId, twin.id]);
      await real.execute('UPDATE time_entries SET minutes = 30 WHERE id IN ($1, $2)', [entry.id, twin.id]);
    });
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/changed while it was being marked as sent/);
    restore();

    restore = interceptOnce(/SET status = 'sent'/, async (real) => {
      await real.execute(`UPDATE invoices SET bill_to_name = 'Someone else' WHERE id = $1`, [invoiceId]);
    });
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(/changed while it was being marked as sent/);
    restore();
    expect((await getInvoice(invoiceId))!.status).toBe('draft');
    expect((await getTimeEntry(twin.id))!.invoiceId).toBe(invoiceId);
  });
});

describe('voiding an invoice', () => {
  async function sentWithEverything() {
    const caseId = await newCase();
    const entry = await createTimeEntry(caseId, time(60, 8500));
    const cost = await createExpense(caseId, expense(1200));
    const job = await addServiceJob(caseId, 7500);
    const { invoiceId } = await createInvoice(caseId, { timeIds: [entry.id], expenseIds: [cost.id], serviceJobIds: [job] });
    await addInvoiceLine(invoiceId, { description: 'Courtesy discount', amountCents: -500 });
    const sent = await markInvoiceSent(invoiceId);
    return { caseId, invoiceId, entry, cost, job, sent };
  }

  const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

  it('with release: puts the items back to unbilled so they go on a new invoice, and every total is right', async () => {
    const { caseId, invoiceId, entry, cost, job, sent } = await sentWithEverything();
    const result = await voidInvoice(invoiceId, 'release');
    expect(result).toMatchObject({ released: 3, problem: null });
    expect(result.invoice).toMatchObject({
      status: 'void',
      number: sent.number,
      issueDate: sent.issueDate,
      totalCents: 8500 + 1200 + 7500 - 500,
      issuedText: sent.issuedText,
    });
    expect(result.invoice.voidedAt).toMatch(LOCAL_DATE_TIME);

    // Unbilled again, exactly like items never invoiced: not locked, editable, offered for billing.
    const freed = (await getTimeEntry(entry.id))!;
    expect(freed).toMatchObject({ invoiceId: null, invoiceNumber: null, invoiceStatus: null });
    expect(isLocked(freed)).toBe(false);
    expect((await getExpense(cost.id))!.invoiceId).toBeNull();
    expect((await listServiceFees(caseId))[0].invoiceId).toBeNull();
    await updateExpense(cost.id, expense(1300));
    expect(await getCaseBillingTotals(caseId)).toEqual({
      unbilledTimeCents: 8500,
      unbilledMinutes: 60,
      unbilledExpenseCents: 1300,
      unbilledServiceCents: 7500,
      draftCents: 0,
      invoicedCents: 0,
      outstandingCents: 0,
    });
    expect((await listUnbilledByCase()).map((row) => row.totalCents)).toEqual([8500 + 1300 + 7500]);
    expect(await getOutstandingTotal()).toEqual({ cents: 0, count: 0 });

    // The typed line stays with the voided invoice.
    const voidDetail = (await getInvoiceDetail(invoiceId))!;
    expect(voidDetail.lines.map((line) => line.amountCents)).toEqual([-500]);
    expect(voidDetail.time).toHaveLength(0);
    expect(voidDetail.itemsDisagree).toBe(false);

    const second = await createInvoice(caseId, { timeIds: [entry.id], expenseIds: [cost.id], serviceJobIds: [job] });
    expect(second).toMatchObject({ added: 3, notAdded: [], problem: null });
    expect((await getCaseBillingTotals(caseId)).draftCents).toBe(8500 + 1300 + 7500);
    const secondSent = await markInvoiceSent(second.invoiceId);
    expect(secondSent.totalCents).toBe(8500 + 1300 + 7500);
    expect(await getCaseBillingTotals(caseId)).toMatchObject({
      unbilledTimeCents: 0,
      unbilledExpenseCents: 0,
      unbilledServiceCents: 0,
      draftCents: 0,
      invoicedCents: 17300,
      outstandingCents: 17300,
    });
    expect(await getOutstandingTotal()).toEqual({ cents: 17300, count: 1 });
    expect((await getInvoice(invoiceId))!.totalCents).toBe(16700);
    expect(await loadInvoiceText(invoiceId)).toBe(sent.issuedText);
  });

  it('without release: leaves the items on it, locked and not offered for a new invoice', async () => {
    const { caseId, invoiceId, entry, cost, job } = await sentWithEverything();
    const result = await voidInvoice(invoiceId, 'keep');
    expect(result).toMatchObject({ released: 0, problem: null, invoice: { status: 'void' } });
    expect(result.invoice.voidedAt).toMatch(LOCAL_DATE_TIME);
    expect((await getTimeEntry(entry.id))!.invoiceId).toBe(invoiceId);
    await expect(updateTimeEntry(entry.id, time(120, 8500))).rejects.toThrow(/marked as void\. It cannot be changed/);
    await expect(deleteExpense(cost.id)).rejects.toThrow(/marked as void/);
    await expect(createInvoice(caseId, { timeIds: [entry.id], expenseIds: [cost.id], serviceJobIds: [job] })).rejects.toThrow(
      /No invoice was created/,
    );
    expect(await getCaseBillingTotals(caseId)).toEqual({
      unbilledTimeCents: 0,
      unbilledMinutes: 0,
      unbilledExpenseCents: 0,
      unbilledServiceCents: 0,
      draftCents: 0,
      invoicedCents: 0,
      outstandingCents: 0,
    });
    expect(await listUnbilledByCase()).toEqual([]);
    expect(await listInvoices()).toHaveLength(1);
  });

  it('keeps a void invoice usable when putting the items back fails part-way, and the button finishes the job', async () => {
    const { caseId, invoiceId, entry, cost, job } = await sentWithEverything();
    const restore = failWhen(/UPDATE expenses SET invoice_id = NULL/);
    const result = await voidInvoice(invoiceId, 'release');
    restore();
    expect(result.invoice.status).toBe('void');
    expect(result.released).toBe(1);
    expect(result.problem).toBe(
      'Invoice INV-1001 is void. Its time entries are available for a new invoice again, but its expenses and service fees could not be: ' +
        'disk I/O error. They are still on the voided invoice and will not be invoiced again. ' +
        'Use “Make these items available for a new invoice” on the invoice to finish.',
    );
    expect((await getTimeEntry(entry.id))!.invoiceId).toBeNull();
    expect((await getExpense(cost.id))!.invoiceId).toBe(invoiceId);
    const detail = (await getInvoiceDetail(invoiceId))!;
    expect(detail.expenses.map((item) => item.id)).toEqual([cost.id]);
    expect(detail.serviceFees.map((item) => item.id)).toEqual([job]);
    expect((await getCaseBillingTotals(caseId)).unbilledExpenseCents).toBe(0);

    expect(await releaseVoidedInvoiceItems(invoiceId)).toEqual({ released: 2, problem: null });
    expect(await releaseVoidedInvoiceItems(invoiceId)).toEqual({ released: 0, problem: null });
    expect(await getCaseBillingTotals(caseId)).toMatchObject({
      unbilledTimeCents: 8500,
      unbilledExpenseCents: 1200,
      unbilledServiceCents: 7500,
      invoicedCents: 0,
      outstandingCents: 0,
    });
    expect((await getInvoice(invoiceId))!).toMatchObject({ status: 'void', totalCents: 16700 });
  });

  it('refuses to put back the items of a draft, a sent or a paid invoice, in the statement itself', async () => {
    const caseId = await newCase();
    const entries = await Promise.all([1, 2, 3].map(() => createTimeEntry(caseId, time(60, 8500))));
    const ids = [];
    for (const entry of entries) ids.push((await createInvoice(caseId, { ...none, timeIds: [entry.id] })).invoiceId);
    await markInvoiceSent(ids[1]);
    await markInvoiceSent(ids[2]);
    await markInvoicePaid(ids[2], '2099-01-01');
    const statuses = ['draft', 'sent', 'paid'];
    for (const [n, id] of ids.entries()) {
      await expect(releaseVoidedInvoiceItems(id)).rejects.toThrow(
        new RegExp(`marked as ${statuses[n]}\\. Only the items on a voided invoice can be made available`),
      );
      expect((await getTimeEntry(entries[n].id))!.invoiceId).toBe(id);
    }
    await expect(releaseVoidedInvoiceItems(9999)).rejects.toThrow(/no longer exists/);
  });

  it('makes a voided invoice impossible to edit, send, pay or void again', async () => {
    const { caseId, invoiceId, entry } = await sentWithEverything();
    const spare = await createTimeEntry(caseId, time(30, 8500));
    await voidInvoice(invoiceId, 'keep');
    const before = (await getInvoiceDetail(invoiceId))!;
    const locked = /marked as void, so it can no longer be changed/;
    await expect(updateInvoiceDetails(invoiceId, { ...before.invoice, notes: 'Changed' })).rejects.toThrow(locked);
    await expect(addInvoiceLine(invoiceId, { description: 'More', amountCents: 100 })).rejects.toThrow(locked);
    await expect(removeInvoiceLine(invoiceId, before.lines[0].id)).rejects.toThrow(locked);
    await expect(removeItemFromDraft(invoiceId, 'time', entry.id)).rejects.toThrow(locked);
    await expect(attachItems(invoiceId, { ...none, timeIds: [spare.id] })).rejects.toThrow(locked);
    await expect(markInvoiceSent(invoiceId)).rejects.toThrow(locked);
    await expect(markInvoicePaid(invoiceId, '2099-01-01')).rejects.toThrow(/already marked as void/);
    await expect(voidInvoice(invoiceId, 'keep')).rejects.toThrow(/void, so it cannot be voided/);
    await expect(voidInvoice(invoiceId, 'release')).rejects.toThrow(/void, so it cannot be voided/);
    await expect(deleteDraftInvoice(invoiceId)).rejects.toThrow(/cannot be deleted/);
    expect(await getInvoiceDetail(invoiceId)).toEqual(before);
  });

  it('cannot void a paid invoice', async () => {
    const { invoiceId, entry } = await sentWithEverything();
    await markInvoicePaid(invoiceId, '2099-01-01');
    await expect(voidInvoice(invoiceId, 'release')).rejects.toThrow(/paid, so it cannot be voided/);
    expect((await getTimeEntry(entry.id))!.invoiceId).toBe(invoiceId);
    expect((await getInvoice(invoiceId))!).toMatchObject({ status: 'paid', voidedAt: null });
  });
});

describe('migration 0010', () => {
  it('applies on top of a database that already has invoices, which get the defaults', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.exec('PRAGMA foreign_keys = ON;');
    const all = migrations();
    expect(all.map((m) => m.fileName)).toContain('0010_invoice_issue.sql');
    for (const migration of all.filter((m) => m.version < 10)) raw.exec(migration.sql);
    raw.exec(`INSERT INTO cases (title, client, jurisdiction, folder_path) VALUES ('Old case', 'A firm', '', 'C:\\Cases\\Old')`);
    raw.exec(`INSERT INTO invoices (case_id, number, issue_date, status, bill_to_name, total_cents) VALUES
      (1, 'INV-1001', '2026-10-01', 'sent', 'A firm', 12345),
      (1, 'INV-1002', '2026-10-02', 'void', 'A firm', 500)`);
    for (const migration of all.filter((m) => m.version >= 10)) raw.exec(migration.sql);
    const [result] = raw.exec('SELECT number, status, total_cents, issued_text, voided_at FROM invoices ORDER BY id');
    expect(result.values).toEqual([
      ['INV-1001', 'sent', 12345, '', null],
      ['INV-1002', 'void', 500, '', null],
    ]);
    raw.close();
  });
});
