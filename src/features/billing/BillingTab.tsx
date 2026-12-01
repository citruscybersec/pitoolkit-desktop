// The case tab "Time & billing": time, expenses and service fees recorded
// against the case, its totals, and its invoices.

import { useCallback, useEffect, useState } from 'react';

import { Link, navigate, useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatMinutes, formatMoney } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import { DEFAULT_HOURLY_RATE_CENTS, getIntegerSetting } from '../../lib/settings';
import type { CaseRecord } from '../../shared/cases';
import { Button, ButtonLink, Callout, Card, ConfirmDialog, EmptyState, ShowMore, Table, useShowMore } from '../../ui';
import { ExpenseDialog } from './ExpenseDialog';
import { ItemPickerDialog } from './ItemPickerDialog';
import { timeWorking } from './invoiceText';
import { TimeEntryDialog } from './TimeEntryDialog';
import { InvoiceStatusBadge, ItemActions, ItemBillingCell, Stat, invoicePath } from './parts';
import {
  SERVICE_STATUS_LABELS,
  createInvoice,
  deleteExpense,
  deleteTimeEntry,
  getCaseBillingTotals,
  listExpenses,
  listInvoices,
  listServiceFees,
  listTimeEntries,
  type CaseBillingTotals,
  type CreateInvoiceResult,
  type Expense,
  type Invoice,
  type ItemSelection,
  type ServiceFee,
  type TimeEntry,
} from './repo';

interface Data {
  time: TimeEntry[];
  expenses: Expense[];
  fees: ServiceFee[];
  invoices: Invoice[];
  totals: CaseBillingTotals;
  defaultRateCents: number | null;
}

type Deleting = { kind: 'time'; item: TimeEntry } | { kind: 'expense'; item: Expense };

export function BillingTab({ record }: { record: CaseRecord }) {
  // A busy case can have thousands of time entries: 100 at a time. The totals still count every one.
  const timeShown = useShowMore(record.id);
  const expensesShown = useShowMore(record.id);
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingTime, setEditingTime] = useState<TimeEntry | null | 'new'>(null);
  const [editingExpense, setEditingExpense] = useState<Expense | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [picking, setPicking] = useState(false);
  const [report, setReport] = useState<CreateInvoiceResult | null>(null);
  const service = useSectionOn('service');
  // "Record a cost for this case" on a service job opens the expense form here, noting who it was for.
  const route = useRoute();
  const costFor = route.query.get('cost-for');
  const [expenseStart, setExpenseStart] = useState('');
  useEffect(() => {
    if (costFor === null) return;
    setExpenseStart(costFor.trim() === '' ? '' : `For ${costFor.trim().slice(0, 200)}: `);
    setEditingExpense('new');
    // Once open, the address loses its request, so going back or reloading does not open the form again.
    navigate(`/cases/${record.id}/billing`, { replace: true });
  }, [costFor, record.id]);

  const load = useCallback(async () => {
    try {
      const [time, expenses, fees, invoices, totals, rate] = await Promise.all([
        listTimeEntries(record.id),
        listExpenses(record.id),
        listServiceFees(record.id),
        listInvoices({ caseId: record.id }),
        getCaseBillingTotals(record.id),
        getIntegerSetting(DEFAULT_HOURLY_RATE_CENTS, -1),
      ]);
      setData({ time, expenses, fees, invoices, totals, defaultRateCents: rate >= 0 ? rate : null });
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [record.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(selection: ItemSelection) {
    const result = await createInvoice(record.id, selection);
    if (result.problem === null && result.notAdded.length === 0) {
      navigate(invoicePath(result.invoiceId));
      return;
    }
    setPicking(false);
    setReport(result);
    await load();
  }

  async function confirmDelete() {
    if (!deleting) return;
    if (deleting.kind === 'time') await deleteTimeEntry(deleting.item.id);
    else await deleteExpense(deleting.item.id);
    await load();
  }

  if (loadError !== null && data === null) {
    return (
      <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
        <p>The time and billing for this case could not be loaded. {loadError}</p>
      </Callout>
    );
  }
  if (data === null) return <p className="muted">Loading…</p>;

  const { totals } = data;
  const unbilledCount =
    data.time.filter((entry) => entry.billable && entry.invoiceId === null).length +
    data.expenses.filter((expense) => expense.billable && expense.invoiceId === null).length +
    data.fees.filter((fee) => fee.invoiceId === null && fee.status !== 'cancelled').length;
  const unbilledCents = totals.unbilledTimeCents + totals.unbilledExpenseCents + totals.unbilledServiceCents;
  // Service fees come from service jobs. With Service off, a case with none does not mention them; fees already
  // recorded still show, because they are money to bill or already billed.
  const showFees = service || data.fees.length > 0;

  return (
    <div className="billing-tab">
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The latest figures could not be loaded, so this page may be out of date. {loadError}</p>
        </Callout>
      )}

      <Card className="billing-summary">
        <dl className="billing-stats">
          <Stat label="Time not invoiced yet" value={formatMoney(totals.unbilledTimeCents)} detail={formatMinutes(totals.unbilledMinutes)} />
          <Stat label="Expenses not invoiced yet" value={formatMoney(totals.unbilledExpenseCents)} />
          {showFees && <Stat label="Service fees not invoiced yet" value={formatMoney(totals.unbilledServiceCents)} />}
          <Stat label="On draft invoices" value={formatMoney(totals.draftCents)} />
          <Stat
            label="Invoiced"
            value={formatMoney(totals.invoicedCents)}
            detail={totals.outstandingCents > 0 ? `${formatMoney(totals.outstandingCents)} not yet paid` : undefined}
          />
        </dl>
        <div className="billing-summary-action">
          <Button variant="primary" onClick={() => setPicking(true)} disabled={unbilledCount === 0}>
            Create invoice
          </Button>
          <p className="hint">
            {unbilledCount === 0
              ? 'Nothing is waiting to be invoiced.'
              : `${unbilledCount} ${unbilledCount === 1 ? 'item' : 'items'} not invoiced yet, ${formatMoney(unbilledCents)}.`}
          </p>
        </div>
      </Card>

      {report && <CreateReport result={report} onDismiss={() => setReport(null)} />}

      <div className="section-header">
        <h2>Time</h2>
        <Button onClick={() => setEditingTime('new')}>Add time</Button>
      </div>
      <div className="billing-section">
        {data.time.length === 0 ? (
          <EmptyState title="No time recorded yet" action={<Button onClick={() => setEditingTime('new')}>Add time</Button>}>
            Record the hours you work on this case. Billable time can then be put on an invoice.
          </EmptyState>
        ) : (
          <>
            <Table
              caption="Time"
              rows={data.time.slice(0, timeShown.limit)}
              rowKey={(entry) => entry.id}
              columns={[
                { key: 'date', header: 'Date', className: 'billing-date col-fit', render: (entry) => formatDate(entry.workDate) },
                { key: 'what', header: 'Description', className: 'billing-wrap', render: (entry) => entry.description },
                { key: 'time', className: 'col-fit', header: 'Time and rate', render: (entry) => timeWorking(entry.minutes, entry.rateCents) },
                { key: 'amount', header: 'Amount', numeric: true, render: (entry) => formatMoney(entry.amountCents) },
                { key: 'billed', className: 'col-fit', header: 'Invoice', render: (entry) => <ItemBillingCell item={entry} billable={entry.billable} /> },
                {
                  key: 'actions',
                  className: 'col-fit',
                  header: <span className="visually-hidden">Actions</span>,
                  render: (entry) => (
                    <ItemActions
                      item={entry}
                      label={`time on ${formatDate(entry.workDate)}`}
                      onEdit={() => setEditingTime(entry)}
                      onDelete={() => setDeleting({ kind: 'time', item: entry })}
                    />
                  ),
                },
              ]}
            />
            <ShowMore shown={Math.min(timeShown.limit, data.time.length)} total={data.time.length} noun="time entries" onMore={timeShown.more} />
          </>
        )}
      </div>

      <div className="section-header">
        <h2>Expenses</h2>
        <Button onClick={() => setEditingExpense('new')}>Add expense</Button>
      </div>
      <div className="billing-section">
        {data.expenses.length === 0 ? (
          <EmptyState title="No expenses yet" action={<Button onClick={() => setEditingExpense('new')}>Add expense</Button>}>
            Record costs for this case, such as parking, copies or filing fees, so they can be billed.
          </EmptyState>
        ) : (
          <>
            <Table
              caption="Expenses"
              rows={data.expenses.slice(0, expensesShown.limit)}
              rowKey={(expense) => expense.id}
              columns={[
                { key: 'date', header: 'Date', className: 'billing-date col-fit', render: (expense) => formatDate(expense.expenseDate) },
                { key: 'what', header: 'Description', className: 'billing-wrap', render: (expense) => expense.description },
                { key: 'amount', header: 'Amount', numeric: true, render: (expense) => formatMoney(expense.amountCents) },
                { key: 'billed', className: 'col-fit', header: 'Invoice', render: (expense) => <ItemBillingCell item={expense} billable={expense.billable} /> },
                {
                  key: 'actions',
                  className: 'col-fit',
                  header: <span className="visually-hidden">Actions</span>,
                  render: (expense) => (
                    <ItemActions
                      item={expense}
                      label={`expense on ${formatDate(expense.expenseDate)}`}
                      onEdit={() => setEditingExpense(expense)}
                      onDelete={() => setDeleting({ kind: 'expense', item: expense })}
                    />
                  ),
                },
              ]}
            />
            <ShowMore shown={Math.min(expensesShown.limit, data.expenses.length)} total={data.expenses.length} noun="expenses" onMore={expensesShown.more} />
          </>
        )}
      </div>

      {showFees && (
        <>
          <div className="section-header">
            <h2>Service fees</h2>
          </div>
          <div className="billing-section">
            {data.fees.length === 0 ? (
              <EmptyState title="No service fees">
                Each service job with a flat fee appears here, ready to bill. Add service jobs and their fees on the Service of process tab.
              </EmptyState>
            ) : (
              <Table
                caption="Service fees"
                rows={data.fees}
                rowKey={(fee) => fee.id}
                columns={[
                  { key: 'who', header: 'Recipient', className: 'billing-wrap', render: (fee) => fee.recipientName },
                  { key: 'status', className: 'col-fit', header: 'Status', render: (fee) => SERVICE_STATUS_LABELS[fee.status] ?? fee.status },
                  {
                    key: 'fee',
                    header: 'Fee',
                    numeric: true,
                    render: (fee) => (
                      <>
                        {formatMoney(fee.totalCents)}
                        {fee.extraFees.length > 0 && (
                          <span className="billing-extra-fees">
                            {[`Flat fee ${formatMoney(fee.feeCents)}`, ...fee.extraFees.map((extra) => `${extra.name} ${formatMoney(extra.amountCents)}`)].join(' + ')}
                          </span>
                        )}
                      </>
                    ),
                  },
                  {
                    key: 'billed',
                    className: 'col-fit',
                    header: 'Invoice',
                    render: (fee) =>
                      fee.status === 'cancelled' && fee.invoiceId === null ? (
                        <span className="muted">Not billable: the job was cancelled</span>
                      ) : (
                        <ItemBillingCell item={fee} />
                      ),
                  },
                ]}
              />
            )}
          </div>
        </>
      )}

      <div className="section-header">
        <h2>Invoices</h2>
      </div>
      <div className="billing-section">
        {data.invoices.length === 0 ? (
          <EmptyState title="No invoices yet">
            Use “Create invoice” above to put the time, expenses and service fees not invoiced yet on an invoice for this case.
          </EmptyState>
        ) : (
          <Table
            caption="Invoices for this case"
            rows={data.invoices}
            rowKey={(invoice) => invoice.id}
            columns={[
              {
                key: 'number',
                className: 'col-fit',
                header: 'Invoice',
                render: (invoice) => (
                  <Link to={invoicePath(invoice.id)} className="link">
                    {invoice.number}
                  </Link>
                ),
              },
              { key: 'date', className: 'col-fit', header: 'Date', render: (invoice) => formatDate(invoice.issueDate) },
              { key: 'to', header: 'Bill to', className: 'billing-wrap', render: (invoice) => invoice.billToName || <span className="muted">Not set</span> },
              { key: 'status', className: 'col-fit', header: 'Status', render: (invoice) => <InvoiceStatusBadge status={invoice.status} /> },
              { key: 'total', header: 'Total', numeric: true, render: (invoice) => formatMoney(invoice.totalCents) },
            ]}
          />
        )}
      </div>

      <TimeEntryDialog
        open={editingTime !== null}
        caseId={record.id}
        entry={editingTime === 'new' ? null : editingTime}
        defaultRateCents={data.defaultRateCents}
        onClose={() => setEditingTime(null)}
        onSaved={() => {
          setEditingTime(null);
          void load();
        }}
      />
      <ExpenseDialog
        open={editingExpense !== null}
        caseId={record.id}
        expense={editingExpense === 'new' ? null : editingExpense}
        initialDescription={expenseStart}
        onClose={() => {
          setEditingExpense(null);
          setExpenseStart('');
        }}
        onSaved={() => {
          setEditingExpense(null);
          setExpenseStart('');
          void load();
        }}
      />
      <ItemPickerDialog
        open={picking}
        caseId={record.id}
        title="Create invoice"
        intro="Tick the items to put on the new invoice. It starts as a draft, so you can still add, remove and check everything before you send it."
        confirmLabel="Create draft invoice"
        busyLabel="Creating…"
        onClose={() => setPicking(false)}
        onConfirm={create}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={deleting?.kind === 'time' ? 'Delete this time entry?' : 'Delete this expense?'}
        confirmLabel={deleting?.kind === 'time' ? 'Delete time' : 'Delete expense'}
        destructive
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      >
        {deleting && (
          <p>
            {deleting.kind === 'time'
              ? `${formatDate(deleting.item.workDate)}, ${deleting.item.description}: ${formatMinutes(deleting.item.minutes)}, ${formatMoney(deleting.item.amountCents)}.`
              : `${formatDate(deleting.item.expenseDate)}, ${deleting.item.description}: ${formatMoney(deleting.item.amountCents)}.`}{' '}
            {deleting.item.invoiceId !== null
              ? `It is also taken off draft invoice ${deleting.item.invoiceNumber ?? ''}.`
              : 'It is removed from this case for good.'}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** What happened when an invoice was created but not everything went on it. */
function CreateReport({ result, onDismiss }: { result: CreateInvoiceResult; onDismiss: () => void }) {
  return (
    <Callout
      tone="warning"
      action={
        <div className="actions">
          <ButtonLink to={invoicePath(result.invoiceId)} variant="primary">
            Open {result.number}
          </ButtonLink>
          <Button variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      }
    >
      {result.problem !== null ? (
        <p>{result.problem}</p>
      ) : (
        <>
          <p>
            Draft invoice {result.number} was created with {result.added} {result.added === 1 ? 'item' : 'items'}. Some chosen
            items were left off:
          </p>
          <ul className="billing-report-list">
            {result.notAdded.map((item) => (
              <li key={`${item.kind}-${item.id}`}>{item.reason}</li>
            ))}
          </ul>
        </>
      )}
    </Callout>
  );
}
