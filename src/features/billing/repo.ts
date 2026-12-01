// Time, expenses, service fees and invoices: every query the billing feature runs.
//
// There are no transactions (each statement may run on a different pooled
// connection), so every write is designed to be safe on its own:
//
// - A draft invoice's total is never stored. It is worked out from the
//   items on it every time it is read, so a draft can never disagree with
//   its items, however a multi-step change ended.
// - Creating an invoice inserts the draft, then attaches the chosen items
//   with one UPDATE per table. Each UPDATE only takes items that are still
//   unbilled (`invoice_id IS NULL`), so an item can never end up on two
//   invoices, and items taken by another invoice first are reported.
// - Deleting a draft is one DELETE. The schema clears `invoice_id` on its
//   items (ON DELETE SET NULL) and removes its typed lines (CASCADE), so
//   everything on it goes back to unbilled in the same statement.
// - Marking an invoice as sent is one UPDATE that works out the total from
//   the items and stores it, together with the invoice text, so the stored
//   total is exactly what the items added up to at that moment and the
//   invoice is never sent without its text. From then on, every write to the
//   invoice or its items is refused in the statement itself
//   (`status = 'draft'`), and copying it gives the stored text.
// - Voiding is one UPDATE that marks the invoice void. Only after that may
//   its items be put back to unbilled, with one UPDATE per table, each
//   refused in SQL unless the invoice is void. If one of those fails, the
//   invoice is void with some items still on it; the screen shows them and
//   offers to put them back, which runs the same statements again.
//
// Service jobs belong to the service feature. This file reads them and
// writes only their `invoice_id`. A job's extra fees (`service_job_fees`) go
// on and off an invoice with their job: the job's billed amount is its flat
// fee plus its extra fees, and each extra fee is its own line under the job.

import { getDb, isCheckViolation, isForeignKeyViolation, isUniqueViolation } from '../../lib/db';
import { formatDate, formatMoney, nowLocalIso, todayIso } from '../../lib/format';
import { INVOICE_NEXT_NUMBER, INVOICE_PREFIX, getIntegerSetting, getSetting, setSetting } from '../../lib/settings';
import { getCase } from '../../shared/cases';
import { getContact } from '../../shared/contacts';
import { MAX_AMOUNT_CENTS, MAX_ENTRY_MINUTES, MAX_RATE_CENTS, sumCents, timeAmountCents } from './amounts';
import { composeInvoiceText } from './invoiceText';

// ---------------------------------------------------------------------------
// Types

export const INVOICE_STATUSES = ['draft', 'sent', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  paid: 'Paid',
  void: 'Void',
};

export const SERVICE_STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  served: 'Served',
  not_served: 'Not served',
  cancelled: 'Cancelled',
};

/** Which invoice an item is on, if any. */
export interface InvoiceLink {
  invoiceId: number | null;
  invoiceNumber: string | null;
  invoiceStatus: InvoiceStatus | null;
}

export interface TimeEntry extends InvoiceLink {
  id: number;
  caseId: number;
  /** `YYYY-MM-DD`. */
  workDate: string;
  minutes: number;
  description: string;
  /** The hourly rate when the work was recorded, in cents. */
  rateCents: number;
  billable: boolean;
  /** `timeAmountCents(minutes, rateCents)`. */
  amountCents: number;
}

export interface Expense extends InvoiceLink {
  id: number;
  caseId: number;
  /** `YYYY-MM-DD`. */
  expenseDate: string;
  description: string;
  amountCents: number;
  billable: boolean;
}

/** An extra fee on a service job, such as out-of-county work. */
export interface ExtraFee {
  id: number;
  name: string;
  amountCents: number;
}

/** A service job's fee, as billing sees it. */
export interface ServiceFee extends InvoiceLink {
  id: number;
  caseId: number;
  recipientName: string;
  status: string;
  /** The job's flat fee alone. */
  feeCents: number;
  /** The job's extra fees, in their order. Each is its own line on the invoice, under the flat fee. */
  extraFees: ExtraFee[];
  /** The flat fee and the extra fees together: what the job adds to an invoice. */
  totalCents: number;
}

export interface Invoice {
  id: number;
  caseId: number;
  caseTitle: string;
  number: string;
  /** `YYYY-MM-DD`. */
  issueDate: string;
  /** `YYYY-MM-DD`, or null if none was given. */
  dueDate: string | null;
  status: InvoiceStatus;
  billToContactId: number | null;
  billToName: string;
  notes: string;
  /**
   * For a draft: worked out from its items now. For any other status: the
   * total stored when it was marked as sent, which never changes.
   */
  totalCents: number;
  /** `YYYY-MM-DD`, set when marked as paid. */
  paidAt: string | null;
  /**
   * The full invoice text as it stood when marked as sent. Empty for a draft,
   * and for an invoice sent before this was stored.
   */
  issuedText: string;
  /** Local `YYYY-MM-DDTHH:MM` it was voided, or null. */
  voidedAt: string | null;
}

export interface InvoiceLine {
  id: number;
  invoiceId: number;
  description: string;
  /** Below zero for a discount. */
  amountCents: number;
}

export interface InvoiceDetail {
  invoice: Invoice;
  time: TimeEntry[];
  expenses: Expense[];
  serviceFees: ServiceFee[];
  lines: InvoiceLine[];
  /** The sum of every line amount on the invoice, worked out now. */
  itemsTotalCents: number;
  /**
   * True when a sent or paid invoice's items no longer add up to the total
   * stored when it was sent (for example, a service job was deleted). The
   * stored total is still the one shown and copied. Not set for a voided
   * invoice, whose items may have been put back to unbilled on purpose.
   */
  itemsDisagree: boolean;
}

export type ItemKind = 'time' | 'expense' | 'service';

export interface ItemSelection {
  timeIds: readonly number[];
  expenseIds: readonly number[];
  serviceJobIds: readonly number[];
}

export interface ItemNotAdded {
  kind: ItemKind;
  id: number;
  /** A full sentence, e.g. "The time entry on Nov 20, 2026 (Surveillance) is already on invoice INV-1002." */
  reason: string;
}

export interface AttachReport {
  /** How many of the chosen items are now on the invoice. */
  added: number;
  /** Chosen items that were not added, each with the reason. */
  notAdded: ItemNotAdded[];
  /** Set when a step failed part-way: what was done, and what to do next. */
  problem: string | null;
}

export interface CreateInvoiceResult extends AttachReport {
  invoiceId: number;
  number: string;
}

export interface CaseBillingTotals {
  unbilledTimeCents: number;
  unbilledMinutes: number;
  unbilledExpenseCents: number;
  unbilledServiceCents: number;
  /** Worked out from the items on this case's draft invoices. */
  draftCents: number;
  /** Stored totals of this case's sent and paid invoices. A voided invoice never counts. */
  invoicedCents: number;
  /** Stored totals of this case's sent invoices that are not yet paid. */
  outstandingCents: number;
}

export interface UnbilledCase {
  caseId: number;
  caseTitle: string;
  timeCents: number;
  expenseCents: number;
  serviceCents: number;
  totalCents: number;
  /** Unbilled, billable items of any amount, including time at a rate of zero. */
  itemCount: number;
}

export interface OutstandingTotal {
  cents: number;
  count: number;
}

// ---------------------------------------------------------------------------
// Shared SQL

/** A time entry's amount in SQL, identical to `timeAmountCents`: whole-number division rounds a half cent up. */
const timeAmountSql = (alias: string) => `((${alias}.minutes * ${alias}.rate_cents + 30) / 60)`;

/** The total of every item on invoice `ref` (a column such as `i.id`, or a placeholder). */
function itemsTotalSql(ref: string): string {
  return `((SELECT COALESCE(SUM(${timeAmountSql('tt')}), 0) FROM time_entries tt WHERE tt.invoice_id = ${ref})
  + (SELECT COALESCE(SUM(ee.amount_cents), 0) FROM expenses ee WHERE ee.invoice_id = ${ref})
  + (SELECT COALESCE(SUM(${jobTotalSql('ss')}), 0) FROM service_jobs ss WHERE ss.invoice_id = ${ref})
  + (SELECT COALESCE(SUM(ll.amount_cents), 0) FROM invoice_lines ll WHERE ll.invoice_id = ${ref}))`;
}

/** How many items, extra fees and typed lines are on invoice `ref`. */
function itemsCountSql(ref: string): string {
  return `((SELECT COUNT(*) FROM time_entries tt WHERE tt.invoice_id = ${ref})
  + (SELECT COUNT(*) FROM expenses ee WHERE ee.invoice_id = ${ref})
  + (SELECT COUNT(*) FROM service_jobs ss WHERE ss.invoice_id = ${ref})
  + (SELECT COUNT(*) FROM service_job_fees xx WHERE xx.job_id IN (SELECT sx.id FROM service_jobs sx WHERE sx.invoice_id = ${ref}))
  + (SELECT COUNT(*) FROM invoice_lines ll WHERE ll.invoice_id = ${ref}))`;
}

/** What service job `alias` adds to an invoice: its flat fee and its extra fees. Identical to `ServiceFee.totalCents`. */
export const jobTotalSql = (alias: string) =>
  `(${alias}.fee_cents + (SELECT COALESCE(SUM(xf.amount_cents), 0) FROM service_job_fees xf WHERE xf.job_id = ${alias}.id))`;

/** Service job `alias`'s extra fees, as a JSON array of `{ id, name, amountCents, sortOrder }`. */
export const extraFeesSql = (alias: string) =>
  `(SELECT json_group_array(json_object('id', xg.id, 'name', xg.name, 'amountCents', xg.amount_cents, 'sortOrder', xg.sort_order))
    FROM service_job_fees xg WHERE xg.job_id = ${alias}.id)`;

/** The extra fees read with `extraFeesSql`, in their order. */
export function extraFeesFrom(json: unknown): ExtraFee[] {
  let parsed: unknown = [];
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : [];
  } catch {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];
  return (parsed as { id: number; name: string; amountCents: number; sortOrder: number }[])
    .filter((fee) => fee !== null && typeof fee === 'object' && Number.isSafeInteger(fee.id))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((fee) => ({ id: fee.id, name: String(fee.name), amountCents: Number(fee.amountCents) }));
}

/**
 * True for an item on an invoice that has left draft (sent, paid, or void
 * with the item left on it). Such an item cannot be changed. An item put
 * back to unbilled from a voided invoice has no invoice and is not locked.
 */
const lockedSql = (table: string) =>
  `EXISTS (SELECT 1 FROM invoices li WHERE li.id = ${table}.invoice_id AND li.status <> 'draft')`;

const placeholders = (count: number, from: number) =>
  Array.from({ length: count }, (_, n) => `$${from + n}`).join(', ');

const ITEM_TABLES: Record<ItemKind, string> = {
  time: 'time_entries',
  expense: 'expenses',
  service: 'service_jobs',
};

/** The rule, beyond being unbilled, for an item to be put on an invoice. */
const BILLABLE_SQL: Record<ItemKind, string> = {
  time: 'billable = 1',
  expense: 'billable = 1',
  service: `status <> 'cancelled' AND ${jobTotalSql('service_jobs')} > 0`,
};

// ---------------------------------------------------------------------------
// Checking input

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_NOTES_LENGTH = 4000;
export const MAX_NAME_LENGTH = 200;
export const MAX_NUMBER_LENGTH = 40;

function checkDate(value: string, what: string): string {
  const trimmed = value.trim();
  if (trimmed === '') throw new Error(`Enter the ${what}.`);
  if (!isIsoDate(trimmed)) throw new Error(`The ${what} is not a real date. Choose it again.`);
  return trimmed;
}

function checkDescription(value: string, example: string): string {
  const trimmed = value.trim();
  if (trimmed === '') throw new Error(`Enter a description, for example “${example}”.`);
  if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
    throw new Error(`The description is too long. Keep it under ${MAX_DESCRIPTION_LENGTH} characters.`);
  }
  return trimmed;
}

function checkId(id: number, what: string): number {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error(`That ${what} could not be found.`);
  return id;
}

export interface TimeEntryInput {
  workDate: string;
  minutes: number;
  description: string;
  rateCents: number;
  billable: boolean;
}

function checkTimeEntry(input: TimeEntryInput): TimeEntryInput {
  const workDate = checkDate(input.workDate, 'date of the work');
  if (!Number.isSafeInteger(input.minutes) || input.minutes < 1) {
    throw new Error('The time must be at least one minute.');
  }
  if (input.minutes > MAX_ENTRY_MINUTES) {
    throw new Error('One entry can be at most 24 hours. Record longer work as one entry for each day.');
  }
  if (!Number.isSafeInteger(input.rateCents) || input.rateCents < 0) {
    throw new Error('Enter the hourly rate in dollars and cents, like 85.00. Enter 0 for work you do not charge for.');
  }
  if (input.rateCents > MAX_RATE_CENTS) {
    throw new Error(`The hourly rate is more than ${formatMoney(MAX_RATE_CENTS)}. Check the amount.`);
  }
  return {
    workDate,
    minutes: input.minutes,
    description: checkDescription(input.description, 'Surveillance at the subject’s home'),
    rateCents: input.rateCents,
    billable: input.billable === true,
  };
}

export interface ExpenseInput {
  expenseDate: string;
  description: string;
  amountCents: number;
  billable: boolean;
}

function checkExpense(input: ExpenseInput): ExpenseInput {
  const expenseDate = checkDate(input.expenseDate, 'date of the expense');
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new Error('Enter the amount in dollars and cents, like 12.50. It must be more than zero.');
  }
  if (input.amountCents > MAX_AMOUNT_CENTS) {
    throw new Error(`The amount is more than ${formatMoney(MAX_AMOUNT_CENTS)}. Check the amount.`);
  }
  return {
    expenseDate,
    description: checkDescription(input.description, 'Court filing fee'),
    amountCents: input.amountCents,
    billable: input.billable === true,
  };
}

// ---------------------------------------------------------------------------
// Reading rows

type Row<T, Booleans extends keyof T = never> = Omit<T, Booleans> & { [K in Booleans]: number };

const asStatus = (value: unknown): InvoiceStatus | null =>
  INVOICE_STATUSES.includes(value as InvoiceStatus) ? (value as InvoiceStatus) : null;

const SELECT_TIME = `SELECT t.id, t.case_id AS caseId, t.work_date AS workDate, t.minutes, t.description,
  t.rate_cents AS rateCents, t.billable, t.invoice_id AS invoiceId, i.number AS invoiceNumber, i.status AS invoiceStatus
FROM time_entries t LEFT JOIN invoices i ON i.id = t.invoice_id`;

function toTimeEntry(row: Row<Omit<TimeEntry, 'amountCents'>, 'billable'>): TimeEntry {
  return {
    ...row,
    billable: row.billable === 1,
    invoiceStatus: asStatus(row.invoiceStatus),
    amountCents: timeAmountCents(row.minutes, row.rateCents),
  };
}

const SELECT_EXPENSE = `SELECT e.id, e.case_id AS caseId, e.expense_date AS expenseDate, e.description,
  e.amount_cents AS amountCents, e.billable, e.invoice_id AS invoiceId, i.number AS invoiceNumber, i.status AS invoiceStatus
FROM expenses e LEFT JOIN invoices i ON i.id = e.invoice_id`;

function toExpense(row: Row<Expense, 'billable'>): Expense {
  return { ...row, billable: row.billable === 1, invoiceStatus: asStatus(row.invoiceStatus) };
}

const SELECT_SERVICE = `SELECT s.id, s.case_id AS caseId, s.recipient_name AS recipientName, s.status,
  s.fee_cents AS feeCents, ${extraFeesSql('s')} AS extrasJson,
  s.invoice_id AS invoiceId, i.number AS invoiceNumber, i.status AS invoiceStatus
FROM service_jobs s LEFT JOIN invoices i ON i.id = s.invoice_id`;

type ServiceFeeRow = Omit<ServiceFee, 'extraFees' | 'totalCents'> & { extrasJson: string | null };

function toServiceFee({ extrasJson, ...row }: ServiceFeeRow): ServiceFee {
  // Fee and extra fees come from the same statement, so the total always agrees with the lines.
  const extraFees = extraFeesFrom(extrasJson);
  return {
    ...row,
    invoiceStatus: asStatus(row.invoiceStatus),
    extraFees,
    totalCents: sumCents([row.feeCents, ...extraFees.map((fee) => fee.amountCents)]),
  };
}

const SELECT_INVOICE = `SELECT i.id, i.case_id AS caseId, c.title AS caseTitle, i.number, i.issue_date AS issueDate,
  i.due_date AS dueDate, i.status, i.bill_to_contact_id AS billToContactId, i.bill_to_name AS billToName, i.notes,
  CASE WHEN i.status = 'draft' THEN ${itemsTotalSql('i.id')} ELSE i.total_cents END AS totalCents,
  i.paid_at AS paidAt, i.issued_text AS issuedText, i.voided_at AS voidedAt
FROM invoices i JOIN cases c ON c.id = i.case_id`;

function toInvoice(row: Invoice): Invoice {
  return { ...row, status: asStatus(row.status) ?? 'draft' };
}

/** Whether an item can no longer be changed because its invoice has been sent. */
export function isLocked(item: InvoiceLink): boolean {
  return item.invoiceId !== null && item.invoiceStatus !== null && item.invoiceStatus !== 'draft';
}

// ---------------------------------------------------------------------------
// Time entries

/** A case's time entries, newest first. */
export async function listTimeEntries(caseId: number): Promise<TimeEntry[]> {
  const db = await getDb();
  const rows = await db.select<Row<Omit<TimeEntry, 'amountCents'>, 'billable'>>(
    `${SELECT_TIME} WHERE t.case_id = $1 ORDER BY t.work_date DESC, t.id DESC`,
    [caseId],
  );
  return rows.map(toTimeEntry);
}

/**
 * A case's time entries on `workDate` for exactly `minutes`, oldest first:
 * the ones a new entry would most likely repeat, such as the same
 * surveillance session added twice.
 */
export async function listMatchingTimeEntries(caseId: number, workDate: string, minutes: number): Promise<TimeEntry[]> {
  if (!isIsoDate(workDate) || !Number.isSafeInteger(minutes)) return [];
  const db = await getDb();
  const rows = await db.select<Row<Omit<TimeEntry, 'amountCents'>, 'billable'>>(
    `${SELECT_TIME} WHERE t.case_id = $1 AND t.work_date = $2 AND t.minutes = $3 ORDER BY t.id`,
    [caseId, workDate, minutes],
  );
  return rows.map(toTimeEntry);
}

export async function getTimeEntry(id: number): Promise<TimeEntry | null> {
  const db = await getDb();
  const rows = await db.select<Row<Omit<TimeEntry, 'amountCents'>, 'billable'>>(`${SELECT_TIME} WHERE t.id = $1`, [id]);
  return rows.length > 0 ? toTimeEntry(rows[0]) : null;
}

export async function createTimeEntry(caseId: number, input: TimeEntryInput): Promise<TimeEntry> {
  const entry = checkTimeEntry(input);
  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      `INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, billable)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [caseId, entry.workDate, entry.minutes, entry.description, entry.rateCents, entry.billable ? 1 : 0],
    );
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new Error('This case no longer exists, so the time could not be saved.');
    throw error;
  }
  const created = await getTimeEntry(result.lastInsertId);
  if (!created) throw new Error('The time was saved but could not be read back. Reload the page to see it.');
  return created;
}

/** Changes a time entry. Refused if it is on an invoice that has been sent. */
export async function updateTimeEntry(id: number, input: TimeEntryInput): Promise<TimeEntry> {
  const entry = checkTimeEntry(input);
  const current = await getTimeEntry(id);
  if (!current) throw new Error('This time entry no longer exists. It may have been deleted.');
  refuseIfLocked('time', current);
  if (current.invoiceId !== null && !entry.billable) {
    throw new Error(
      `This time is on draft invoice ${current.invoiceNumber ?? ''}. Remove it from the invoice before marking it as not billable.`,
    );
  }
  const db = await getDb();
  const result = await db.execute(
    `UPDATE time_entries SET work_date = $1, minutes = $2, description = $3, rate_cents = $4, billable = $5
     WHERE id = $6 AND NOT ${lockedSql('time_entries')} AND (invoice_id IS NULL OR $5 = 1)`,
    [entry.workDate, entry.minutes, entry.description, entry.rateCents, entry.billable ? 1 : 0, id],
  );
  if (result.rowsAffected === 0) await explainItemRefusal('time', id);
  const updated = await getTimeEntry(id);
  if (!updated) throw new Error('This time entry no longer exists. It may have been deleted.');
  return updated;
}

/** Deletes a time entry. Refused if it is on an invoice that has been sent. Deleting one already gone does nothing. */
export async function deleteTimeEntry(id: number): Promise<void> {
  const db = await getDb();
  const result = await db.execute(`DELETE FROM time_entries WHERE id = $1 AND NOT ${lockedSql('time_entries')}`, [id]);
  if (result.rowsAffected === 0) await explainItemRefusal('time', id, true);
}

// ---------------------------------------------------------------------------
// Expenses

/** A case's expenses, newest first. */
export async function listExpenses(caseId: number): Promise<Expense[]> {
  const db = await getDb();
  const rows = await db.select<Row<Expense, 'billable'>>(
    `${SELECT_EXPENSE} WHERE e.case_id = $1 ORDER BY e.expense_date DESC, e.id DESC`,
    [caseId],
  );
  return rows.map(toExpense);
}

export async function getExpense(id: number): Promise<Expense | null> {
  const db = await getDb();
  const rows = await db.select<Row<Expense, 'billable'>>(`${SELECT_EXPENSE} WHERE e.id = $1`, [id]);
  return rows.length > 0 ? toExpense(rows[0]) : null;
}

export async function createExpense(caseId: number, input: ExpenseInput): Promise<Expense> {
  const expense = checkExpense(input);
  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      `INSERT INTO expenses (case_id, expense_date, description, amount_cents, billable) VALUES ($1, $2, $3, $4, $5)`,
      [caseId, expense.expenseDate, expense.description, expense.amountCents, expense.billable ? 1 : 0],
    );
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new Error('This case no longer exists, so the expense could not be saved.');
    throw error;
  }
  const created = await getExpense(result.lastInsertId);
  if (!created) throw new Error('The expense was saved but could not be read back. Reload the page to see it.');
  return created;
}

/** Changes an expense. Refused if it is on an invoice that has been sent. */
export async function updateExpense(id: number, input: ExpenseInput): Promise<Expense> {
  const expense = checkExpense(input);
  const current = await getExpense(id);
  if (!current) throw new Error('This expense no longer exists. It may have been deleted.');
  refuseIfLocked('expense', current);
  if (current.invoiceId !== null && !expense.billable) {
    throw new Error(
      `This expense is on draft invoice ${current.invoiceNumber ?? ''}. Remove it from the invoice before marking it as not billable.`,
    );
  }
  const db = await getDb();
  const result = await db.execute(
    `UPDATE expenses SET expense_date = $1, description = $2, amount_cents = $3, billable = $4
     WHERE id = $5 AND NOT ${lockedSql('expenses')} AND (invoice_id IS NULL OR $4 = 1)`,
    [expense.expenseDate, expense.description, expense.amountCents, expense.billable ? 1 : 0, id],
  );
  if (result.rowsAffected === 0) await explainItemRefusal('expense', id);
  const updated = await getExpense(id);
  if (!updated) throw new Error('This expense no longer exists. It may have been deleted.');
  return updated;
}

/** Deletes an expense. Refused if it is on an invoice that has been sent. Deleting one already gone does nothing. */
export async function deleteExpense(id: number): Promise<void> {
  const db = await getDb();
  const result = await db.execute(`DELETE FROM expenses WHERE id = $1 AND NOT ${lockedSql('expenses')}`, [id]);
  if (result.rowsAffected === 0) await explainItemRefusal('expense', id, true);
}

// ---------------------------------------------------------------------------
// Service fees (read only, apart from invoice_id)

/** A case's service jobs that carry a fee or extra fees, oldest first. Cancelled jobs are included but are never billable. */
export async function listServiceFees(caseId: number): Promise<ServiceFee[]> {
  const db = await getDb();
  const rows = await db.select<ServiceFeeRow>(`${SELECT_SERVICE} WHERE s.case_id = $1 AND ${jobTotalSql('s')} > 0 ORDER BY s.id`, [
    caseId,
  ]);
  return rows.map(toServiceFee);
}

/** Whether a service fee can be put on an invoice now. */
export function isBillableServiceFee(fee: ServiceFee): boolean {
  return fee.invoiceId === null && fee.status !== 'cancelled' && fee.totalCents > 0;
}

// ---------------------------------------------------------------------------
// Explaining a refused change

const ITEM_NAMES: Record<ItemKind, string> = { time: 'time entry', expense: 'expense', service: 'service fee' };

function lockedMessage(kind: ItemKind, item: InvoiceLink): string {
  const status = item.invoiceStatus ? INVOICE_STATUS_LABELS[item.invoiceStatus].toLowerCase() : 'sent';
  const what = kind === 'time' ? 'This time' : kind === 'expense' ? 'This expense' : 'This service fee';
  return `${what} is on invoice ${item.invoiceNumber ?? ''}, which is marked as ${status}. It cannot be changed or deleted, so the invoice stays exactly as it was sent.`;
}

function refuseIfLocked(kind: ItemKind, item: InvoiceLink): void {
  if (isLocked(item)) throw new Error(lockedMessage(kind, item));
}

/** After a guarded write changed nothing: throws the reason. With `goneIsFine`, a missing item is not an error. */
async function explainItemRefusal(kind: ItemKind, id: number, goneIsFine = false): Promise<void> {
  const item = kind === 'time' ? await getTimeEntry(id) : kind === 'expense' ? await getExpense(id) : null;
  if (!item) {
    if (goneIsFine) return;
    throw new Error(`This ${ITEM_NAMES[kind]} no longer exists. It may have been deleted.`);
  }
  refuseIfLocked(kind, item);
  if (item.invoiceId !== null && !item.billable) {
    throw new Error(`This ${ITEM_NAMES[kind]} is on a draft invoice. Remove it from the invoice first.`);
  }
  throw new Error(`The ${ITEM_NAMES[kind]} could not be saved. Try again.`);
}

// ---------------------------------------------------------------------------
// Invoices: reading

export interface InvoiceFilter {
  caseId?: number;
  /** Omitted or `'all'`: every status. */
  status?: InvoiceStatus | 'all';
}

/** Invoices, newest first. */
export async function listInvoices(filter: InvoiceFilter = {}): Promise<Invoice[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.caseId !== undefined) {
    params.push(filter.caseId);
    where.push(`i.case_id = $${params.length}`);
  }
  if (filter.status !== undefined && filter.status !== 'all') {
    if (!INVOICE_STATUSES.includes(filter.status)) throw new Error(`Unknown invoice status "${filter.status}".`);
    params.push(filter.status);
    where.push(`i.status = $${params.length}`);
  }
  const db = await getDb();
  const rows = await db.select<Invoice>(
    `${SELECT_INVOICE}${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY i.issue_date DESC, i.id DESC`,
    params,
  );
  return rows.map(toInvoice);
}

/** One row of the invoice list: an invoice without its stored text and notes. */
export type InvoiceListRow = Omit<Invoice, 'issuedText' | 'notes'>;

/**
 * The newest `limit` invoices with this status (or every status), and how
 * many there are in all. Two statements, however many invoices there are.
 */
export async function listInvoicePage(
  status: InvoiceStatus | 'all',
  limit: number,
): Promise<{ rows: InvoiceListRow[]; total: number }> {
  if (status !== 'all' && !INVOICE_STATUSES.includes(status)) throw new Error(`Unknown invoice status "${status}".`);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Ask for at least one invoice.');
  const where = status === 'all' ? '' : ' WHERE i.status = $1';
  const params: unknown[] = status === 'all' ? [] : [status];
  const db = await getDb();
  const [rows, count] = await Promise.all([
    db.select<InvoiceListRow>(
      `SELECT i.id, i.case_id AS caseId, c.title AS caseTitle, i.number, i.issue_date AS issueDate,
         i.due_date AS dueDate, i.status, i.bill_to_contact_id AS billToContactId, i.bill_to_name AS billToName,
         CASE WHEN i.status = 'draft' THEN ${itemsTotalSql('i.id')} ELSE i.total_cents END AS totalCents,
         i.paid_at AS paidAt, i.voided_at AS voidedAt
       FROM invoices i JOIN cases c ON c.id = i.case_id${where}
       ORDER BY i.issue_date DESC, i.id DESC LIMIT $${params.length + 1}`,
      [...params, limit],
    ),
    db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM invoices i${where}`, params),
  ]);
  return { rows: rows.map((row) => ({ ...row, status: asStatus(row.status) ?? 'draft' })), total: count[0]?.n ?? 0 };
}

export async function getInvoice(id: number): Promise<Invoice | null> {
  const db = await getDb();
  const rows = await db.select<Invoice>(`${SELECT_INVOICE} WHERE i.id = $1`, [id]);
  return rows.length > 0 ? toInvoice(rows[0]) : null;
}

/** An invoice with every item on it, in date order, or null if it no longer exists. */
export async function getInvoiceDetail(id: number): Promise<InvoiceDetail | null> {
  const invoice = await getInvoice(id);
  if (!invoice) return null;
  const db = await getDb();
  const [timeRows, expenseRows, serviceRows, lines] = await Promise.all([
    db.select<Row<Omit<TimeEntry, 'amountCents'>, 'billable'>>(
      `${SELECT_TIME} WHERE t.invoice_id = $1 ORDER BY t.work_date, t.id`,
      [id],
    ),
    db.select<Row<Expense, 'billable'>>(`${SELECT_EXPENSE} WHERE e.invoice_id = $1 ORDER BY e.expense_date, e.id`, [id]),
    db.select<ServiceFeeRow>(`${SELECT_SERVICE} WHERE s.invoice_id = $1 ORDER BY s.id`, [id]),
    db.select<InvoiceLine>(
      `SELECT id, invoice_id AS invoiceId, description, amount_cents AS amountCents
       FROM invoice_lines WHERE invoice_id = $1 ORDER BY sort_order, id`,
      [id],
    ),
  ]);
  return detailFrom(invoice, timeRows, expenseRows, serviceRows, lines);
}

/**
 * Every invoice of a case with every item on it, by invoice id. Five
 * statements for the whole case, however many invoices it has; each detail is
 * the same as `getInvoiceDetail` gives for that invoice.
 */
export async function getInvoiceDetailsForCase(caseId: number): Promise<Map<number, InvoiceDetail>> {
  const db = await getDb();
  const onCase = 'IN (SELECT id FROM invoices WHERE case_id = $1)';
  const [invoices, timeRows, expenseRows, serviceRows, lines] = await Promise.all([
    db.select<Invoice>(`${SELECT_INVOICE} WHERE i.case_id = $1`, [caseId]),
    db.select<Row<Omit<TimeEntry, 'amountCents'>, 'billable'>>(
      `${SELECT_TIME} WHERE t.invoice_id ${onCase} ORDER BY t.work_date, t.id`,
      [caseId],
    ),
    db.select<Row<Expense, 'billable'>>(`${SELECT_EXPENSE} WHERE e.invoice_id ${onCase} ORDER BY e.expense_date, e.id`, [caseId]),
    db.select<ServiceFeeRow>(`${SELECT_SERVICE} WHERE s.invoice_id ${onCase} ORDER BY s.id`, [caseId]),
    db.select<InvoiceLine>(
      `SELECT id, invoice_id AS invoiceId, description, amount_cents AS amountCents
       FROM invoice_lines WHERE invoice_id ${onCase} ORDER BY sort_order, id`,
      [caseId],
    ),
  ]);
  const of = <T extends { invoiceId: number | null }>(rows: T[], id: number) => rows.filter((row) => row.invoiceId === id);
  return new Map(
    invoices.map((row) => {
      const invoice = toInvoice(row);
      return [invoice.id, detailFrom(invoice, of(timeRows, invoice.id), of(expenseRows, invoice.id), of(serviceRows, invoice.id), of(lines, invoice.id))];
    }),
  );
}

function detailFrom(
  invoice: Invoice,
  timeRows: Row<Omit<TimeEntry, 'amountCents'>, 'billable'>[],
  expenseRows: Row<Expense, 'billable'>[],
  serviceRows: ServiceFeeRow[],
  lines: InvoiceLine[],
): InvoiceDetail {
  const time = timeRows.map(toTimeEntry);
  const expenses = expenseRows.map(toExpense);
  const serviceFees = serviceRows.map(toServiceFee);
  const itemsTotalCents = sumCents([
    ...time.map((entry) => entry.amountCents),
    ...expenses.map((expense) => expense.amountCents),
    ...serviceFees.map((fee) => fee.totalCents),
    ...lines.map((line) => line.amountCents),
  ]);
  // A draft's total is always its items: use the sum of the lines just read, so the two always agree on screen.
  const shown = invoice.status === 'draft' ? { ...invoice, totalCents: itemsTotalCents } : invoice;
  return {
    invoice: shown,
    time,
    expenses,
    serviceFees,
    lines,
    itemsTotalCents,
    itemsDisagree: (invoice.status === 'sent' || invoice.status === 'paid') && itemsTotalCents !== invoice.totalCents,
  };
}

/** The number of items, extra fees and typed lines on an invoice. */
export function itemCount(detail: InvoiceDetail): number {
  const extras = detail.serviceFees.reduce((n, fee) => n + fee.extraFees.length, 0);
  return detail.time.length + detail.expenses.length + detail.serviceFees.length + extras + detail.lines.length;
}

// ---------------------------------------------------------------------------
// Invoices: creating

export const DEFAULT_INVOICE_PREFIX = 'INV-';
export const DEFAULT_INVOICE_NEXT_NUMBER = 1001;
/** How many numbers in a row may already be taken before giving up. */
const NUMBER_ATTEMPTS = 500;

/**
 * Inserts a draft with the next free number: the prefix setting plus the
 * next-number setting. A number already used is skipped. The setting is
 * advanced only after the row exists, so a failure never burns a number;
 * if advancing fails, the next invoice simply skips the used number.
 */
async function insertDraft(
  caseId: number,
  billToContactId: number | null,
  billToName: string,
): Promise<{ id: number; number: string }> {
  const prefix = (await getSetting(INVOICE_PREFIX)) ?? DEFAULT_INVOICE_PREFIX;
  let next = await getIntegerSetting(INVOICE_NEXT_NUMBER, DEFAULT_INVOICE_NEXT_NUMBER);
  if (next < 1) next = DEFAULT_INVOICE_NEXT_NUMBER;
  const db = await getDb();
  for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt += 1, next += 1) {
    const number = `${prefix.trim()}${next}`;
    try {
      // One statement, so the check and the insert cannot be separated. The
      // schema's own UNIQUE tells capital letters apart; to a person INV-1001
      // and inv-1001 are the same invoice number, so this does not.
      const result = await db.execute(
        `INSERT INTO invoices (case_id, number, issue_date, status, bill_to_contact_id, bill_to_name)
         SELECT $1, $2, $3, 'draft', $4, $5
         WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE lower(number) = lower($2))`,
        [caseId, number, todayIso(), billToContactId, billToName],
      );
      if (result.rowsAffected === 0) continue;
      try {
        await setSetting(INVOICE_NEXT_NUMBER, String(next + 1));
      } catch (error) {
        // Harmless: the next invoice finds this number taken and moves on.
        console.error('The next invoice number could not be saved.', error);
      }
      return { id: result.lastInsertId, number };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error(
    `The invoice numbers from ${prefix}${next - NUMBER_ATTEMPTS} to ${prefix}${next - 1} are all used. Set a higher next invoice number in Settings.`,
  );
}

function cleanSelection(selection: ItemSelection): Record<ItemKind, number[]> {
  const clean = (ids: readonly number[]) => [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0);
  return {
    time: clean(selection.timeIds),
    expense: clean(selection.expenseIds),
    service: clean(selection.serviceJobIds),
  };
}

const KINDS: ItemKind[] = ['time', 'expense', 'service'];

/**
 * Creates a draft invoice for a case from the chosen unbilled items.
 *
 * Steps, each its own statement: insert the draft (with the next free
 * number), then attach the chosen time, expenses and service fees, one
 * table at a time. If attaching fails part-way, the draft is kept with
 * whatever was attached and `problem` says so; the draft can be completed
 * with `attachItems` or deleted with `deleteDraftInvoice`, which puts
 * everything back to unbilled.
 *
 * Throws, with nothing saved, if the case is gone, nothing chosen can be
 * invoiced, or the draft itself could not be inserted.
 */
export async function createInvoice(caseId: number, selection: ItemSelection): Promise<CreateInvoiceResult> {
  const chosen = cleanSelection(selection);
  if (KINDS.every((kind) => chosen[kind].length === 0)) throw new Error('Tick at least one item to put on the invoice.');

  const record = await getCase(caseId);
  if (!record) throw new Error('This case no longer exists, so no invoice was created.');

  // Check before creating anything, so a stale screen does not leave an empty draft behind.
  const available = await countAvailable(caseId, chosen);
  if (available === 0) {
    const reasons = await reasonsNotAdded(chosen, null);
    throw new Error(
      `No invoice was created, because none of the chosen items can be invoiced now. ${reasons.map((r) => r.reason).join(' ')}`,
    );
  }

  // The bill-to defaults to the case's client. Failing to read the contact must not stop the invoice.
  const client = record.clientContactId !== null ? await getContact(record.clientContactId).catch(() => null) : null;
  const billToName = (client?.name ?? record.client).trim().slice(0, MAX_NAME_LENGTH);

  let draft: { id: number; number: string };
  try {
    draft = await insertDraft(caseId, client?.id ?? null, billToName);
  } catch (error) {
    throw new Error(`The invoice could not be created. Nothing was saved. ${messageOf(error)}`);
  }

  const report = await attachChosen(draft.id, draft.number, chosen, true);
  return { invoiceId: draft.id, number: draft.number, ...report };
}

/** Puts more unbilled items from the invoice's case on a draft invoice. */
export async function attachItems(invoiceId: number, selection: ItemSelection): Promise<AttachReport> {
  const chosen = cleanSelection(selection);
  if (KINDS.every((kind) => chosen[kind].length === 0)) throw new Error('Tick at least one item to add.');
  const invoice = await getInvoice(invoiceId);
  if (!invoice) throw new Error('This invoice no longer exists. It may have been deleted.');
  if (invoice.status !== 'draft') throw invoiceLockedError(invoice);
  return attachChosen(invoiceId, invoice.number, chosen, false);
}

async function countAvailable(caseId: number, chosen: Record<ItemKind, number[]>): Promise<number> {
  const db = await getDb();
  let count = 0;
  for (const kind of KINDS) {
    const ids = chosen[kind];
    if (ids.length === 0) continue;
    const rows = await db.select<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${ITEM_TABLES[kind]}
       WHERE case_id = $1 AND invoice_id IS NULL AND ${BILLABLE_SQL[kind]} AND id IN (${placeholders(ids.length, 2)})`,
      [caseId, ...ids],
    );
    count += rows[0]?.n ?? 0;
  }
  return count;
}

/**
 * Attaches each kind of item with a single UPDATE that only takes items that
 * are still unbilled, billable, on the invoice's case, while the invoice is a
 * draft. Stops at the first failure and says what was done.
 */
async function attachChosen(
  invoiceId: number,
  number: string,
  chosen: Record<ItemKind, number[]>,
  creating: boolean,
): Promise<AttachReport> {
  const db = await getDb();
  let added = 0;
  const done: string[] = [];
  let problem: string | null = null;

  for (const kind of KINDS) {
    const ids = chosen[kind];
    if (ids.length === 0) continue;
    try {
      const result = await db.execute(
        `UPDATE ${ITEM_TABLES[kind]} SET invoice_id = $1
         WHERE id IN (${placeholders(ids.length, 2)}) AND invoice_id IS NULL AND ${BILLABLE_SQL[kind]}
           AND case_id = (SELECT case_id FROM invoices WHERE id = $1 AND status = 'draft')`,
        [invoiceId, ...ids],
      );
      added += result.rowsAffected;
      done.push(KIND_PLURALS[kind]);
    } catch (error) {
      const remaining = KINDS.slice(KINDS.indexOf(kind)).filter((k) => chosen[k].length > 0).map((k) => KIND_PLURALS[k]);
      const start = creating ? `Draft invoice ${number} was created` : `Some items were added to invoice ${number}`;
      const sofar = done.length > 0 ? ` with the chosen ${listWords(done)}` : '';
      problem =
        `${start}${sofar}, but the ${listWords(remaining)} could not be added: ${messageOf(error)} ` +
        `Open the draft and use “Add items” to add the rest, or delete the draft to put everything back to not invoiced yet.`;
      break;
    }
  }

  let notAdded: ItemNotAdded[] = [];
  if (problem === null) {
    try {
      notAdded = await reasonsNotAdded(chosen, invoiceId);
    } catch (error) {
      console.error('Could not work out which items were left off the invoice.', error);
    }
  }
  return { added, notAdded, problem };
}

const KIND_PLURALS: Record<ItemKind, string> = { time: 'time entries', expense: 'expenses', service: 'service fees' };

function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const trimmed = text.trim();
  if (trimmed === '') return 'Something went wrong.';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** For each chosen item not on invoice `invoiceId`: a sentence saying why. */
async function reasonsNotAdded(chosen: Record<ItemKind, number[]>, invoiceId: number | null): Promise<ItemNotAdded[]> {
  const db = await getDb();
  const out: ItemNotAdded[] = [];
  for (const kind of KINDS) {
    const ids = chosen[kind];
    if (ids.length === 0) continue;
    const list = placeholders(ids.length, 1);
    const found = new Map<number, { label: string; reason: string | null }>();
    if (kind === 'service') {
      const rows = (await db.select<ServiceFeeRow>(`${SELECT_SERVICE} WHERE s.id IN (${list})`, ids)).map(toServiceFee);
      for (const row of rows) {
        const label = `The service fee for ${row.recipientName}`;
        found.set(row.id, { label, reason: itemReason(row, invoiceId, row.status === 'cancelled' ? 'the job was cancelled' : row.totalCents <= 0 ? 'the job has no fee' : null) });
      }
    } else if (kind === 'time') {
      const rows = (await db.select<Row<Omit<TimeEntry, 'amountCents'>, 'billable'>>(`${SELECT_TIME} WHERE t.id IN (${list})`, ids)).map(toTimeEntry);
      for (const row of rows) {
        const label = `The time on ${formatDate(row.workDate)} (${shorten(row.description)})`;
        found.set(row.id, { label, reason: itemReason(row, invoiceId, row.billable ? null : 'it is marked as not billable') });
      }
    } else {
      const rows = (await db.select<Row<Expense, 'billable'>>(`${SELECT_EXPENSE} WHERE e.id IN (${list})`, ids)).map(toExpense);
      for (const row of rows) {
        const label = `The expense on ${formatDate(row.expenseDate)} (${shorten(row.description)})`;
        found.set(row.id, { label, reason: itemReason(row, invoiceId, row.billable ? null : 'it is marked as not billable') });
      }
    }
    for (const id of ids) {
      const item = found.get(id);
      if (!item) {
        out.push({ kind, id, reason: `A chosen ${ITEM_NAMES[kind]} was deleted, so it was left off.` });
      } else if (item.reason !== null) {
        out.push({ kind, id, reason: `${item.label} was left off: ${item.reason}.` });
      }
    }
  }
  return out;
}

/** Why an item is not on the invoice, or null if it is. */
function itemReason(item: InvoiceLink, invoiceId: number | null, notBillable: string | null): string | null {
  if (invoiceId !== null && item.invoiceId === invoiceId) return null;
  if (item.invoiceId !== null) return `it is already on invoice ${item.invoiceNumber ?? ''}`.trimEnd();
  if (notBillable) return notBillable;
  return 'it belongs to another case';
}

function shorten(text: string): string {
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

// ---------------------------------------------------------------------------
// Invoices: changing a draft

function invoiceLockedError(invoice: Invoice): Error {
  return new Error(
    `Invoice ${invoice.number} is marked as ${INVOICE_STATUS_LABELS[invoice.status].toLowerCase()}, so it can no longer be changed.`,
  );
}

/** After a guarded write to an invoice changed nothing: the reason. */
async function invoiceRefusal(id: number, fallback: string): Promise<Error> {
  const invoice = await getInvoice(id);
  if (!invoice) return new Error('This invoice no longer exists. It may have been deleted.');
  if (invoice.status !== 'draft') return invoiceLockedError(invoice);
  return new Error(fallback);
}

export interface InvoiceDetailsInput {
  number: string;
  issueDate: string;
  dueDate: string | null;
  billToContactId: number | null;
  billToName: string;
  notes: string;
}

/** Changes a draft's number, dates, bill-to and notes. */
export async function updateInvoiceDetails(id: number, input: InvoiceDetailsInput): Promise<Invoice> {
  const number = input.number.trim();
  if (number === '') throw new Error('Enter an invoice number.');
  if (number.length > MAX_NUMBER_LENGTH) throw new Error(`The invoice number is too long. Keep it under ${MAX_NUMBER_LENGTH} characters.`);
  const issueDate = checkDate(input.issueDate, 'invoice date');
  const dueText = (input.dueDate ?? '').trim();
  const dueDate = dueText === '' ? null : checkDate(dueText, 'due date');
  if (dueDate !== null && dueDate < issueDate) throw new Error('The due date is before the invoice date. Check both dates.');
  const billToName = input.billToName.trim();
  if (billToName === '') throw new Error('Enter who the invoice is for.');
  if (billToName.length > MAX_NAME_LENGTH) throw new Error(`The bill-to name is too long. Keep it under ${MAX_NAME_LENGTH} characters.`);
  if (input.notes.length > MAX_NOTES_LENGTH) throw new Error(`The notes are too long. Keep them under ${MAX_NOTES_LENGTH} characters.`);
  if (input.billToContactId !== null) checkId(input.billToContactId, 'contact');

  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      `UPDATE invoices SET number = $1, issue_date = $2, due_date = $3, bill_to_contact_id = $4, bill_to_name = $5, notes = $6
       WHERE id = $7 AND status = 'draft'
         AND NOT EXISTS (SELECT 1 FROM invoices WHERE id <> $7 AND lower(number) = lower($1))`,
      [number, issueDate, dueDate, input.billToContactId, billToName, input.notes.trimEnd(), id],
    );
  } catch (error) {
    if (isUniqueViolation(error)) throw new Error(`Another invoice already uses the number ${number}. Choose a different number.`);
    if (isForeignKeyViolation(error)) throw new Error('The chosen contact no longer exists. Choose the bill-to contact again.');
    throw error;
  }
  if (result.rowsAffected === 0) {
    const clash = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM invoices WHERE id <> $1 AND lower(number) = lower($2)', [id, number]);
    if ((clash[0]?.n ?? 0) > 0) throw new Error(`Another invoice already uses the number ${number}. Choose a different number.`);
    throw await invoiceRefusal(id, 'The invoice details could not be saved. Try again.');
  }
  const updated = await getInvoice(id);
  if (!updated) throw new Error('This invoice no longer exists. It may have been deleted.');
  return updated;
}

export interface InvoiceLineInput {
  description: string;
  /** Below zero for a discount. Not zero. */
  amountCents: number;
}

/** Adds a typed line (a discount or a one-off charge) to a draft. */
export async function addInvoiceLine(invoiceId: number, input: InvoiceLineInput): Promise<void> {
  const description = checkDescription(input.description, 'Courtesy discount');
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents === 0) {
    throw new Error('Enter an amount in dollars and cents. Use a minus sign for a discount, like -25.00.');
  }
  if (Math.abs(input.amountCents) > MAX_AMOUNT_CENTS) {
    throw new Error(`The amount is more than ${formatMoney(MAX_AMOUNT_CENTS)} either way. Check the amount.`);
  }
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO invoice_lines (invoice_id, description, amount_cents, sort_order)
     SELECT id, $2, $3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM invoice_lines WHERE invoice_id = $1)
     FROM invoices WHERE id = $1 AND status = 'draft'`,
    [invoiceId, description, input.amountCents],
  );
  if (result.rowsAffected === 0) throw await invoiceRefusal(invoiceId, 'The line could not be added. Try again.');
}

/** Removes a typed line from a draft. Removing one already gone does nothing. */
export async function removeInvoiceLine(invoiceId: number, lineId: number): Promise<void> {
  const db = await getDb();
  const result = await db.execute(
    `DELETE FROM invoice_lines WHERE id = $1 AND invoice_id = $2
       AND EXISTS (SELECT 1 FROM invoices WHERE id = $2 AND status = 'draft')`,
    [lineId, invoiceId],
  );
  if (result.rowsAffected === 0) {
    const invoice = await getInvoice(invoiceId);
    if (!invoice) throw new Error('This invoice no longer exists. It may have been deleted.');
    if (invoice.status !== 'draft') throw invoiceLockedError(invoice);
  }
}

/** Takes an item off a draft; it goes back to unbilled. Taking off one that is no longer on it does nothing. */
export async function removeItemFromDraft(invoiceId: number, kind: ItemKind, itemId: number): Promise<void> {
  const db = await getDb();
  const result = await db.execute(
    `UPDATE ${ITEM_TABLES[kind]} SET invoice_id = NULL
     WHERE id = $1 AND invoice_id = $2 AND EXISTS (SELECT 1 FROM invoices WHERE id = $2 AND status = 'draft')`,
    [itemId, invoiceId],
  );
  if (result.rowsAffected === 0) {
    const invoice = await getInvoice(invoiceId);
    if (!invoice) throw new Error('This invoice no longer exists. It may have been deleted.');
    if (invoice.status !== 'draft') throw invoiceLockedError(invoice);
  }
}

/**
 * Deletes a draft. Its time, expenses and service fees go back to unbilled
 * and its typed lines are removed, in the same statement. Deleting a draft
 * already gone does nothing; a sent, paid or void invoice cannot be deleted.
 */
export async function deleteDraftInvoice(id: number): Promise<void> {
  const db = await getDb();
  const result = await db.execute(`DELETE FROM invoices WHERE id = $1 AND status = 'draft'`, [id]);
  if (result.rowsAffected === 0) {
    const invoice = await getInvoice(id);
    if (!invoice) return;
    throw new Error(
      `Invoice ${invoice.number} is marked as ${INVOICE_STATUS_LABELS[invoice.status].toLowerCase()}, so it cannot be deleted.${invoice.status === 'sent' ? ' Void it instead.' : ''}`,
    );
  }
  // The schema has already cleared these (ON DELETE SET NULL). This only
  // matters if the database ever ran without foreign keys: no item may
  // point at an invoice that does not exist.
  for (const kind of KINDS) {
    await db.execute(
      `UPDATE ${ITEM_TABLES[kind]} SET invoice_id = NULL
       WHERE invoice_id = $1 AND NOT EXISTS (SELECT 1 FROM invoices WHERE id = $1)`,
      [id],
    );
  }
}

// ---------------------------------------------------------------------------
// Invoices: sent, paid, void

/**
 * Locks a draft: works out its total from its items and stores it, with the
 * invoice text, in one statement. From then on neither the invoice nor its
 * items can change, and copying it gives exactly the stored text.
 */
export async function markInvoiceSent(id: number): Promise<Invoice> {
  const detail = await getInvoiceDetail(id);
  if (!detail) throw new Error('This invoice no longer exists. It may have been deleted.');
  if (detail.invoice.status !== 'draft') throw invoiceLockedError(detail.invoice);
  if (itemCount(detail) === 0) throw new Error('This invoice has nothing on it. Add items before marking it as sent.');
  const cancelled = detail.serviceFees.filter((fee) => fee.status === 'cancelled');
  if (cancelled.length > 0) {
    throw new Error(
      `The service job for ${cancelled.map((fee) => fee.recipientName).join(', ')} was cancelled. Remove its fee from the invoice before marking it as sent.`,
    );
  }
  if (detail.itemsTotalCents < 0) {
    throw new Error('The total is below zero. Check the discount lines before marking the invoice as sent.');
  }
  if (detail.invoice.billToName.trim() === '') {
    throw new Error('Enter who the invoice is for, under “Bill to”, before marking it as sent.');
  }
  // The text is built from `detail`, read just above. Without a transaction
  // the items or details could change before the UPDATE runs, and the stored
  // text would then disagree with the stored total. So the UPDATE only
  // applies if, in the same statement, the items still add up to the total
  // the text shows, the number of items and lines is the same (an item added
  // and another removed for the same amount), and the invoice's own details
  // printed in the text (number, dates, bill-to, notes) are unchanged. The
  // stored total is still worked out by the SQL itself, so it is always
  // exactly what the items add up to; the guard makes it equal to the total
  // in the text too. The remaining gap, an item's wording edited in the same
  // instant, would need a second person on a one-person app.
  const text = await composeInvoiceText(detail);
  const { invoice } = detail;
  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      `UPDATE invoices SET status = 'sent', total_cents = ${itemsTotalSql('$1')}, issued_text = $2
       WHERE id = $1 AND status = 'draft'
         AND ${itemsTotalSql('$1')} = $3 AND ${itemsCountSql('$1')} = $4
         AND number = $5 AND issue_date = $6 AND due_date IS $7 AND bill_to_contact_id IS $8
         AND bill_to_name = $9 AND notes = $10`,
      [
        id,
        text,
        detail.itemsTotalCents,
        itemCount(detail),
        invoice.number,
        invoice.issueDate,
        invoice.dueDate,
        invoice.billToContactId,
        invoice.billToName,
        invoice.notes,
      ],
    );
  } catch (error) {
    if (isCheckViolation(error)) throw new Error('The invoice could not be marked as sent. Reload the page and try again.');
    throw error;
  }
  if (result.rowsAffected === 0) {
    throw await invoiceRefusal(
      id,
      'The invoice changed while it was being marked as sent, so it was not marked as sent. Check the items and the total, then try again.',
    );
  }
  const sent = await getInvoice(id);
  if (!sent) throw new Error('This invoice no longer exists. It may have been deleted.');
  return sent;
}

/**
 * The invoice as text, for pasting into an email. A draft's text is built
 * from its items and details as they are now. Any other invoice gives the
 * text stored when it was marked as sent, exactly, however its contact, case
 * or items have changed since. An invoice sent before that text was stored
 * (an empty `issued_text`) has none, so its text is built fresh, with its
 * stored total.
 */
export async function loadInvoiceText(invoiceId: number): Promise<string> {
  const detail = await getInvoiceDetail(invoiceId);
  if (!detail) throw new Error('This invoice no longer exists. It may have been deleted.');
  if (detail.invoice.status !== 'draft' && detail.invoice.issuedText !== '') return detail.invoice.issuedText;
  return composeInvoiceText(detail);
}

/** Records that a sent invoice was paid, on `paidDate` (`YYYY-MM-DD`). */
export async function markInvoicePaid(id: number, paidDate: string): Promise<Invoice> {
  const paidAt = checkDate(paidDate, 'date it was paid');
  const invoice = await getInvoice(id);
  if (!invoice) throw new Error('This invoice no longer exists. It may have been deleted.');
  if (invoice.status === 'draft') throw new Error('Mark the invoice as sent before marking it as paid.');
  if (invoice.status !== 'sent') {
    throw new Error(`Invoice ${invoice.number} is already marked as ${INVOICE_STATUS_LABELS[invoice.status].toLowerCase()}.`);
  }
  if (paidAt < invoice.issueDate) throw new Error('The payment date is before the invoice date. Check the date.');
  const db = await getDb();
  const result = await db.execute(`UPDATE invoices SET status = 'paid', paid_at = $1 WHERE id = $2 AND status = 'sent'`, [
    paidAt,
    id,
  ]);
  if (result.rowsAffected === 0) throw new Error('The invoice changed while you were looking at it. Reload the page and try again.');
  const paid = await getInvoice(id);
  if (!paid) throw new Error('This invoice no longer exists. It may have been deleted.');
  return paid;
}

/** What happens to a voided invoice's time, expenses and service fees. */
export type VoidOutcome =
  /** They go back to unbilled, so they can go on a new invoice. */
  | 'release'
  /** They stay on the voided invoice and are not billed again (written off). */
  | 'keep';

export interface VoidResult {
  invoice: Invoice;
  /** How many items were put back to unbilled. */
  released: number;
  /** Set when putting the items back failed part-way: what was done, and what to do next. */
  problem: string | null;
}

export interface ReleaseResult {
  released: number;
  problem: string | null;
}

/**
 * Voids a sent invoice. It keeps its number, dates, stored total and stored
 * text as a record, and can never be changed, sent, paid or voided again.
 * Typed lines stay on it. With `'release'`, its time, expenses and service
 * fees are then put back to unbilled. A paid invoice cannot be voided.
 *
 * The invoice is marked void first, in one statement. Only then are the
 * items released, one statement per table. If a release step fails, the
 * invoice stays void, `problem` says which items are still on it, and
 * `releaseVoidedInvoiceItems` finishes the job.
 */
export async function voidInvoice(id: number, outcome: VoidOutcome): Promise<VoidResult> {
  if (outcome !== 'release' && outcome !== 'keep') throw new Error('Choose what happens to the invoice’s items.');
  const invoice = await getInvoice(id);
  if (!invoice) throw new Error('This invoice no longer exists. It may have been deleted.');
  if (invoice.status === 'draft') throw new Error('A draft cannot be voided. Delete it instead.');
  if (invoice.status !== 'sent') {
    throw new Error(`Invoice ${invoice.number} is marked as ${INVOICE_STATUS_LABELS[invoice.status].toLowerCase()}, so it cannot be voided.`);
  }
  const db = await getDb();
  const result = await db.execute(`UPDATE invoices SET status = 'void', voided_at = $2 WHERE id = $1 AND status = 'sent'`, [
    id,
    nowLocalIso(),
  ]);
  if (result.rowsAffected === 0) throw new Error('The invoice changed while you were looking at it. Reload the page and try again.');

  const release = outcome === 'release' ? await releaseSteps(id, invoice.number) : { released: 0, problem: null };
  const voided = await getInvoice(id);
  if (!voided) throw new Error('This invoice no longer exists. It may have been deleted.');
  return { invoice: voided, ...release };
}

/**
 * Puts the time, expenses and service fees still on a voided invoice back to
 * unbilled. Safe to run again: items already released are not touched.
 * Refused, in each statement, for an invoice that is not void.
 */
export async function releaseVoidedInvoiceItems(id: number): Promise<ReleaseResult> {
  const before = await getInvoice(id);
  if (!before) throw new Error('This invoice no longer exists. It may have been deleted.');
  const release = await releaseSteps(id, before.number);
  // The statements themselves only act on a void invoice; this explains a refusal.
  const after = await getInvoice(id);
  if (!after) throw new Error('This invoice no longer exists. It may have been deleted.');
  if (after.status !== 'void') {
    throw new Error(
      `Invoice ${after.number} is marked as ${INVOICE_STATUS_LABELS[after.status].toLowerCase()}. Only the items on a voided invoice can be made available for a new invoice.`,
    );
  }
  return release;
}

async function releaseSteps(id: number, number: string): Promise<ReleaseResult> {
  const db = await getDb();
  let released = 0;
  const done: string[] = [];
  for (const kind of KINDS) {
    try {
      // For service jobs, billing writes only `invoice_id`.
      const result = await db.execute(
        `UPDATE ${ITEM_TABLES[kind]} SET invoice_id = NULL
         WHERE invoice_id = $1 AND (SELECT status FROM invoices WHERE id = $1) = 'void'`,
        [id],
      );
      released += result.rowsAffected;
      done.push(KIND_PLURALS[kind]);
    } catch (error) {
      const remaining = KINDS.slice(KINDS.indexOf(kind)).map((k) => KIND_PLURALS[k]);
      const what =
        done.length > 0
          ? `Its ${listWords(done)} are available for a new invoice again, but its ${listWords(remaining)} could not be: `
          : `Its ${listWords(remaining)} could not be made available for a new invoice: `;
      return {
        released,
        problem:
          `Invoice ${number} is void. ${what}${messageOf(error)} ` +
          `They are still on the voided invoice and will not be invoiced again. Use “Make these items available for a new invoice” on the invoice to finish.`,
      };
    }
  }
  return { released, problem: null };
}

// ---------------------------------------------------------------------------
// Totals

export async function getCaseBillingTotals(caseId: number): Promise<CaseBillingTotals> {
  const db = await getDb();
  const rows = await db.select<CaseBillingTotals>(
    `SELECT
       (SELECT COALESCE(SUM(${timeAmountSql('t')}), 0) FROM time_entries t
         WHERE t.case_id = $1 AND t.billable = 1 AND t.invoice_id IS NULL) AS unbilledTimeCents,
       (SELECT COALESCE(SUM(t.minutes), 0) FROM time_entries t
         WHERE t.case_id = $1 AND t.billable = 1 AND t.invoice_id IS NULL) AS unbilledMinutes,
       (SELECT COALESCE(SUM(e.amount_cents), 0) FROM expenses e
         WHERE e.case_id = $1 AND e.billable = 1 AND e.invoice_id IS NULL) AS unbilledExpenseCents,
       (SELECT COALESCE(SUM(${jobTotalSql('s')}), 0) FROM service_jobs s
         WHERE s.case_id = $1 AND s.invoice_id IS NULL AND s.status <> 'cancelled') AS unbilledServiceCents,
       (SELECT COALESCE(SUM(${itemsTotalSql('i.id')}), 0) FROM invoices i
         WHERE i.case_id = $1 AND i.status = 'draft') AS draftCents,
       (SELECT COALESCE(SUM(i.total_cents), 0) FROM invoices i
         WHERE i.case_id = $1 AND i.status IN ('sent', 'paid')) AS invoicedCents,
       (SELECT COALESCE(SUM(i.total_cents), 0) FROM invoices i
         WHERE i.case_id = $1 AND i.status = 'sent') AS outstandingCents`,
    [caseId],
  );
  return rows[0];
}

/**
 * Every case with unbilled, billable items, by title. The unbilled items are
 * added up table by table and then joined to their cases, so the work done
 * grows with the items waiting to be invoiced, not with every case on file.
 */
export async function listUnbilledByCase(): Promise<UnbilledCase[]> {
  const db = await getDb();
  const rows = await db.select<Omit<UnbilledCase, 'totalCents'>>(
    `WITH items (case_id, time_cents, expense_cents, service_cents, n) AS (
       SELECT t.case_id, SUM(${timeAmountSql('t')}), 0, 0, COUNT(*) FROM time_entries t
         WHERE t.invoice_id IS NULL AND t.billable = 1 GROUP BY t.case_id
       UNION ALL
       SELECT e.case_id, 0, SUM(e.amount_cents), 0, COUNT(*) FROM expenses e
         WHERE e.invoice_id IS NULL AND e.billable = 1 GROUP BY e.case_id
       UNION ALL
       SELECT s.case_id, 0, 0, SUM(${jobTotalSql('s')}), COUNT(*) FROM service_jobs s
         WHERE s.invoice_id IS NULL AND s.status <> 'cancelled' AND ${jobTotalSql('s')} > 0 GROUP BY s.case_id
     )
     SELECT c.id AS caseId, c.title AS caseTitle, SUM(i.time_cents) AS timeCents, SUM(i.expense_cents) AS expenseCents,
       SUM(i.service_cents) AS serviceCents, SUM(i.n) AS itemCount
     FROM items i JOIN cases c ON c.id = i.case_id
     GROUP BY c.id
     ORDER BY c.title COLLATE NOCASE, c.id`,
  );
  return rows.map((row) => ({ ...row, totalCents: sumCents([row.timeCents, row.expenseCents, row.serviceCents]) }));
}

/** Invoices marked as sent and not yet paid: how many, and what they add up to. */
export async function getOutstandingTotal(): Promise<OutstandingTotal> {
  const db = await getDb();
  const rows = await db.select<OutstandingTotal>(
    `SELECT COALESCE(SUM(total_cents), 0) AS cents, COUNT(*) AS count FROM invoices WHERE status = 'sent'`,
  );
  return rows[0] ?? { cents: 0, count: 0 };
}
