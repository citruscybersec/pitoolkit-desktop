// The "Billing" screen: what is waiting to be billed on each case, and every invoice.

import { useCallback, useEffect, useState } from 'react';

import { Link, navigate, useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatMoney, todayIso } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import { Badge, Button, Callout, Card, EmptyState, Field, PageHeader, Select, ShowMore, Table, useShowMore } from '../../ui';
import { InvoiceStatusBadge, Stat, invoicePath } from './parts';
import {
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  getOutstandingTotal,
  listInvoicePage,
  listUnbilledByCase,
  type InvoiceListRow,
  type InvoiceStatus,
  type OutstandingTotal,
  type UnbilledCase,
} from './repo';

type Filter = InvoiceStatus | 'all';

const FILTER_OPTIONS = [
  { value: 'all', label: 'All invoices' },
  ...INVOICE_STATUSES.map((status) => ({ value: status, label: INVOICE_STATUS_LABELS[status] })),
];

const EMPTY_TEXT: Record<Filter, string> = {
  all: 'Invoices are created from a case’s Time & billing tab, from the time, expenses and service fees not invoiced yet.',
  draft: 'There are no draft invoices. A new invoice starts as a draft until you mark it as sent.',
  sent: 'No invoices are waiting to be paid.',
  paid: 'No invoices have been marked as paid yet.',
  void: 'No invoices have been voided.',
};

interface Data {
  unbilled: UnbilledCase[];
  invoices: InvoiceListRow[];
  /** How many invoices there are with this filter, shown or not. */
  invoiceTotal: number;
  outstanding: OutstandingTotal;
}

export function BillingOverview() {
  const { query } = useRoute();
  const raw = query.get('status');
  const filter: Filter = raw !== null && (INVOICE_STATUSES as readonly string[]).includes(raw) ? (raw as InvoiceStatus) : 'all';
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // With Service off, the service fees column shows only while there are fees in it.
  const service = useSectionOn('service');
  // Long lists show 100 rows, then 100 more at a time.
  const invoicesShown = useShowMore(filter);
  const unbilledShown = useShowMore();
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    try {
      const [unbilled, invoices, outstanding] = await Promise.all([
        listUnbilledByCase(),
        listInvoicePage(filter, invoicesShown.limit),
        getOutstandingTotal(),
      ]);
      setData({ unbilled, invoices: invoices.rows, invoiceTotal: invoices.total, outstanding });
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoadingMore(false);
    }
  }, [filter, invoicesShown.limit]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = todayIso();
  const unbilledTotal = data ? data.unbilled.reduce((sum, row) => sum + row.totalCents, 0) : 0;

  return (
    <section className="billing-screen">
      <PageHeader title="Billing" />

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The billing figures could not be loaded. {loadError}</p>
        </Callout>
      )}
      {data === null && loadError === null && <p className="muted">Loading…</p>}

      {data !== null && (
        <>
          <Card className="billing-summary">
            <dl className="billing-stats">
              <Stat
                label="Outstanding"
                value={formatMoney(data.outstanding.cents)}
                detail={`${data.outstanding.count} sent ${data.outstanding.count === 1 ? 'invoice' : 'invoices'} not yet paid`}
              />
              <Stat
                label="Not invoiced yet"
                value={formatMoney(unbilledTotal)}
                detail={`on ${data.unbilled.length} ${data.unbilled.length === 1 ? 'case' : 'cases'}`}
              />
            </dl>
          </Card>

          <div className="section-header">
            <h2>Work not invoiced yet, by case</h2>
          </div>
          <div className="billing-section">
            {data.unbilled.length === 0 ? (
              <EmptyState title="Nothing waiting to be invoiced">
                Time, expenses and service fees not yet on an invoice are added up here, case by case. Record them on a case’s
                Time &amp; billing tab.
              </EmptyState>
            ) : (
              <Table
                caption="Work not invoiced yet, by case"
                rows={data.unbilled.slice(0, unbilledShown.limit)}
                rowKey={(row) => row.caseId}
                columns={[
                  {
                    key: 'case',
                    header: 'Case',
                    className: 'billing-wrap',
                    render: (row) => (
                      <Link to={`/cases/${row.caseId}/billing`} className="link">
                        {row.caseTitle}
                      </Link>
                    ),
                  },
                  { key: 'time', header: 'Time', numeric: true, render: (row) => formatMoney(row.timeCents) },
                  { key: 'expenses', header: 'Expenses', numeric: true, render: (row) => formatMoney(row.expenseCents) },
                  ...(service || data.unbilled.some((row) => row.serviceCents !== 0)
                    ? [{ key: 'service', header: 'Service fees', numeric: true, render: (row: (typeof data.unbilled)[number]) => formatMoney(row.serviceCents) }]
                    : []),
                  { key: 'total', header: 'Total', numeric: true, render: (row) => <strong>{formatMoney(row.totalCents)}</strong> },
                ]}
              />
            )}
            <ShowMore
              shown={Math.min(unbilledShown.limit, data.unbilled.length)}
              total={data.unbilled.length}
              noun="cases"
              onMore={unbilledShown.more}
            />
          </div>

          <div className="section-header">
            <h2>Invoices</h2>
            <div className="billing-filter">
              <Field label="Show">
                <Select
                  value={filter}
                  onChange={(value) => navigate(value === 'all' ? '/billing' : `/billing?status=${value}`, { replace: true })}
                  options={FILTER_OPTIONS}
                />
              </Field>
            </div>
          </div>
          <div className="billing-section">
            {data.invoices.length === 0 ? (
              <EmptyState title={filter === 'all' ? 'No invoices yet' : `No ${INVOICE_STATUS_LABELS[filter].toLowerCase()} invoices`}>
                {EMPTY_TEXT[filter]}
              </EmptyState>
            ) : (
              <Table
                caption="Invoices"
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
                  { key: 'case', header: 'Case', className: 'billing-wrap', render: (invoice) => invoice.caseTitle },
                  {
                    key: 'to',
                    header: 'Bill to',
                    className: 'billing-wrap',
                    render: (invoice) => invoice.billToName || <span className="muted">Not set</span>,
                  },
                  { key: 'date', className: 'col-fit', header: 'Date', render: (invoice) => formatDate(invoice.issueDate) },
                  {
                    key: 'due',
                    className: 'col-fit',
                    header: 'Due',
                    render: (invoice) =>
                      invoice.dueDate ? (
                        <span className="billing-item-status">
                          {formatDate(invoice.dueDate)}
                          {invoice.status === 'sent' && invoice.dueDate < today && <Badge tone="danger">Overdue</Badge>}
                        </span>
                      ) : (
                        <span className="muted">None</span>
                      ),
                  },
                  { key: 'status', className: 'col-fit', header: 'Status', render: (invoice) => <InvoiceStatusBadge status={invoice.status} /> },
                  { key: 'total', header: 'Total', numeric: true, render: (invoice) => formatMoney(invoice.totalCents) },
                ]}
              />
            )}
            {data.invoices.length > 0 && (
              <ShowMore
                shown={data.invoices.length}
                total={data.invoiceTotal}
                noun="invoices"
                busy={loadingMore}
                onMore={() => {
                  setLoadingMore(true);
                  invoicesShown.more();
                }}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}
