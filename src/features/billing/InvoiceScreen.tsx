// One invoice: `/billing/invoices/:invoiceId`.
//
// A draft can be changed freely; its total is worked out from its items
// every time. Marking it as sent fixes the total and the invoice text and
// locks it. Voiding keeps it as a record; its items can go back to unbilled.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatDateTime, formatMoney, todayIso } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import { ContactPicker } from '../../shared/ContactPicker';
import { InvoiceDocument } from '../documents';
import { Button, Callout, Card, ConfirmDialog, DateInput, Dialog, EmptyState, Field, FieldRow, MoneyInput, More, PageHeader, Table, TextArea, TextInput } from '../../ui';
import { MAX_AMOUNT_CENTS } from './amounts';
import { ItemPickerDialog } from './ItemPickerDialog';
import { timeWorking } from './invoiceText';
import { InvoiceStatusBadge } from './parts';
import {
  INVOICE_STATUS_LABELS,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_NOTES_LENGTH,
  MAX_NUMBER_LENGTH,
  SERVICE_STATUS_LABELS,
  addInvoiceLine,
  attachItems,
  deleteDraftInvoice,
  getInvoiceDetail,
  itemCount,
  loadInvoiceText,
  markInvoicePaid,
  markInvoiceSent,
  removeInvoiceLine,
  releaseVoidedInvoiceItems,
  removeItemFromDraft,
  updateInvoiceDetails,
  voidInvoice,
  type Invoice,
  type InvoiceDetail,
  type ItemKind,
  type ItemSelection,
  type VoidOutcome,
} from './repo';

type Loaded =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'missing' }
  | { state: 'ready'; detail: InvoiceDetail };

type Notice = { tone: 'info' | 'warning'; text: ReactNode } | null;

type Confirming = 'send' | 'void' | 'delete' | 'release' | null;

/** One line of the invoice, whatever it came from. */
interface ItemRow {
  key: string;
  /** `extra`: an extra fee of the service job just above; it comes off the invoice with its job. */
  kind: ItemKind | 'line' | 'extra';
  id: number;
  date: string;
  description: string;
  detail: ReactNode;
  amountCents: number;
  /** Shown instead of the amount: a job charged only by its extra fees. */
  amountText?: string;
}

export function InvoiceScreen({ invoiceId }: { invoiceId: string }) {
  const id = /^\d+$/.test(invoiceId) ? Number(invoiceId) : null;
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [notice, setNotice] = useState<Notice>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  // The Word invoice is made by Documents.
  const documents = useSectionOn('documents');
  const [paying, setPaying] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingLine, setAddingLine] = useState(false);
  const [copyText, setCopyText] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [detailsDirty, setDetailsDirty] = useState(false);
  const [voidOutcome, setVoidOutcome] = useState<VoidOutcome>('release');

  const load = useCallback(async () => {
    if (id === null) {
      setLoaded({ state: 'missing' });
      return;
    }
    try {
      const detail = await getInvoiceDetail(id);
      setLoaded(detail ? { state: 'ready', detail } : { state: 'missing' });
    } catch (error) {
      setLoaded({ state: 'error', message: errorMessage(error) });
    }
  }, [id]);

  useEffect(() => {
    setLoaded({ state: 'loading' });
    setNotice(null);
    void load();
  }, [load]);

  /** Runs a change; on failure shows why and reloads, since the invoice may have changed or gone. */
  async function act(action: () => Promise<unknown>, done?: ReactNode): Promise<boolean> {
    try {
      await action();
      setNotice(done ? { tone: 'info', text: done } : null);
      await load();
      return true;
    } catch (error) {
      setNotice({ tone: 'warning', text: errorMessage(error) });
      await load();
      return false;
    }
  }

  /**
   * For dialogs that show their own error: reloads either way, so a screen
   * whose invoice was sent or deleted elsewhere shows what is true now.
   */
  async function withReload(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } finally {
      await load();
    }
  }

  if (loaded.state === 'loading') {
    return (
      <section className="billing-screen">
        <p className="muted">Loading invoice…</p>
      </section>
    );
  }
  if (loaded.state === 'error') {
    return (
      <section className="billing-screen">
        <PageHeader title="Invoice" back={{ to: '/billing', label: 'Billing' }} />
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The invoice could not be loaded. {loaded.message}</p>
        </Callout>
      </section>
    );
  }
  if (loaded.state === 'missing') {
    return (
      <section className="billing-screen">
        <PageHeader title="Invoice not found" back={{ to: '/billing', label: 'Billing' }} />
        {notice?.tone === 'warning' && (
          <Callout tone="warning">
            <p>{notice.text}</p>
          </Callout>
        )}
        <p>
          This invoice no longer exists. It may have been deleted; when a draft is deleted, its items go back to not invoiced yet
          on the case.
        </p>
      </section>
    );
  }

  const { detail } = loaded;
  const { invoice } = detail;
  const draft = invoice.status === 'draft';
  const voided = invoice.status === 'void';
  const caseBilling = `/cases/${invoice.caseId}/billing`;
  /** Time, expenses and service fees still on the invoice (typed lines always stay). */
  const attachedCount = detail.time.length + detail.expenses.length + detail.serviceFees.length;

  async function copy() {
    setCopying(true);
    try {
      const text = await loadInvoiceText(invoice.id);
      try {
        await navigator.clipboard.writeText(text);
        setNotice({ tone: 'info', text: 'The invoice was copied as text. Paste it into your email.' });
      } catch {
        // The clipboard was refused: show the text so it can be copied by hand.
        setCopyText(text);
      }
    } catch (error) {
      setNotice({ tone: 'warning', text: `The invoice could not be copied. ${errorMessage(error)}` });
      await load();
    } finally {
      setCopying(false);
    }
  }

  function startSend() {
    if (detailsDirty) {
      setNotice({ tone: 'warning', text: 'Save or undo your changes to the details before marking the invoice as sent.' });
      return;
    }
    setConfirming('send');
  }

  const rows: ItemRow[] = [
    ...detail.time.map((entry) => ({
      key: `time-${entry.id}`,
      kind: 'time' as const,
      id: entry.id,
      date: formatDate(entry.workDate),
      description: entry.description,
      detail: timeWorking(entry.minutes, entry.rateCents),
      amountCents: entry.amountCents,
    })),
    ...detail.expenses.map((expense) => ({
      key: `expense-${expense.id}`,
      kind: 'expense' as const,
      id: expense.id,
      date: formatDate(expense.expenseDate),
      description: expense.description,
      detail: 'Expense',
      amountCents: expense.amountCents,
    })),
    ...detail.serviceFees.flatMap((fee): ItemRow[] => [
      {
        key: `service-${fee.id}`,
        kind: 'service' as const,
        id: fee.id,
        date: '',
        description: `Service on ${fee.recipientName}`,
        detail:
          fee.status === 'cancelled' ? (
            <span className="problem">Cancelled: remove this fee before sending</span>
          ) : (
            `Service fee · ${SERVICE_STATUS_LABELS[fee.status] ?? fee.status}`
          ),
        amountCents: fee.feeCents,
        // Kept, so the job can be taken off the invoice here, but with no "$0.00" when only its extra fees are charged.
        ...(fee.feeCents === 0 && fee.extraFees.length > 0 ? { amountText: 'No flat fee' } : {}),
      },
      ...fee.extraFees.map((extra) => ({
        key: `extra-${extra.id}`,
        kind: 'extra' as const,
        id: extra.id,
        date: '',
        description: extra.name,
        detail: `Extra fee · service on ${fee.recipientName}`,
        amountCents: extra.amountCents,
      })),
    ]),
    ...detail.lines.map((line) => ({
      key: `line-${line.id}`,
      kind: 'line' as const,
      id: line.id,
      date: '',
      description: line.description,
      detail: line.amountCents < 0 ? 'Discount' : 'Charge',
      amountCents: line.amountCents,
    })),
  ];

  async function remove(row: ItemRow) {
    const kind = row.kind;
    if (kind === 'extra') return;
    setRemoving(row.key);
    await act(
      () => (kind === 'line' ? removeInvoiceLine(invoice.id, row.id) : removeItemFromDraft(invoice.id, kind, row.id)),
      kind === 'line' ? null : `“${row.description}” was taken off the invoice. It is “Not invoiced yet” again and can go on another invoice.`,
    );
    setRemoving(null);
  }

  const actions = (
    <div className="actions">
      {draft && (
        <Button variant="primary" onClick={startSend}>
          Mark as sent
        </Button>
      )}
      {invoice.status === 'sent' && (
        <Button variant="primary" onClick={() => setPaying(true)}>
          Mark as paid
        </Button>
      )}
      <Button onClick={() => void copy()} busy={copying} busyLabel="Copying…">
        Copy as text
      </Button>
      {draft && (
        <Button variant="danger" onClick={() => setConfirming('delete')}>
          Delete draft
        </Button>
      )}
      {invoice.status === 'sent' && (
        <Button
          variant="danger"
          onClick={() => {
            setVoidOutcome('release');
            setConfirming('void');
          }}
        >
          Void
        </Button>
      )}
    </div>
  );

  const meta = (
    <span className="billing-invoice-meta">
      <InvoiceStatusBadge status={invoice.status} />
      <Link to={caseBilling} className="link">
        {invoice.caseTitle}
      </Link>
      {invoice.status === 'paid' && invoice.paidAt && <span>Paid on {formatDate(invoice.paidAt)}</span>}
      {voided && invoice.voidedAt && <span>Voided on {formatDateTime(invoice.voidedAt)}</span>}
    </span>
  );

  return (
    <section className="billing-screen">
      <PageHeader title={`Invoice ${invoice.number}`} meta={meta} back={{ to: caseBilling, label: invoice.caseTitle }} actions={actions} />

      {notice && (
        <Callout tone={notice.tone} action={<Button variant="ghost" onClick={() => setNotice(null)}>Dismiss</Button>}>
          <p>{notice.text}</p>
        </Callout>
      )}
      {!draft && (
        <Callout tone="info">
          <p>
            {voided ? (
              <>
                This invoice was voided{invoice.voidedAt ? ` on ${formatDateTime(invoice.voidedAt)}` : ''} and cannot be
                changed, sent or paid.
                <More>It is kept as a record. “Copy as text” still gives the invoice exactly as it was sent.</More>
              </>
            ) : (
              <>
                {invoice.status === 'paid'
                  ? 'This invoice has been paid, so it and its items cannot be changed.'
                  : 'This invoice has been sent, so it and its items cannot be changed.'}
                <More>“Copy as text” gives the invoice exactly as it was sent.</More>
              </>
            )}
          </p>
        </Callout>
      )}
      {detail.itemsDisagree && (
        <Callout tone="warning">
          <p>
            The items below now add up to {formatMoney(detail.itemsTotalCents)}, but this invoice was sent for{' '}
            {formatMoney(invoice.totalCents)}. The total sent is kept.
            <More>
              Something on it was changed elsewhere afterwards, for example a service job’s fee. The total sent is what this
              invoice shows and copies.
            </More>
          </p>
        </Callout>
      )}

      {draft ? (
        <InvoiceDetailsForm
          key={invoice.id}
          invoice={invoice}
          onDirtyChange={setDetailsDirty}
          onSave={(input) => act(() => updateInvoiceDetails(invoice.id, input), 'The details were saved.')}
        />
      ) : (
        <InvoiceDetailsView invoice={invoice} />
      )}

      {!draft && invoice.issuedText !== '' && (
        <>
          <div className="section-header">
            <h2>The invoice as sent</h2>
          </div>
          <Card className="billing-section">
            <pre className="billing-issued-text" aria-label={`Invoice ${invoice.number} as it was sent`}>
              {invoice.issuedText}
            </pre>
          </Card>
        </>
      )}

      <div className="section-header">
        <h2>Items</h2>
        {draft && (
          <div className="actions">
            <Button onClick={() => setAdding(true)}>Add items</Button>
            <Button onClick={() => setAddingLine(true)}>Add line</Button>
          </div>
        )}
      </div>
      {voided && attachedCount > 0 && (
        <Callout tone="info" action={<Button onClick={() => setConfirming('release')}>Make these items available for a new invoice</Button>}>
          <p>
            The time, expenses and service fees below are still on this voided invoice, so they will not be invoiced.
          </p>
        </Callout>
      )}
      {voided && attachedCount === 0 && (
        <p className="hint">
          This invoice’s time, expenses and service fees were made available for a new invoice on the case, so they are no
          longer listed here.
        </p>
      )}
      <div className="billing-section">
        {itemCount(detail) === 0 ? (
          <EmptyState
            title="Nothing on this invoice yet"
            action={draft ? <Button onClick={() => setAdding(true)}>Add items</Button> : undefined}
          >
            {draft
              ? 'Add the case’s time, expenses and service fees not invoiced yet, or type a line such as a discount.'
              : voided
                ? 'Nothing is on this voided invoice any more.'
                : 'This invoice has no items.'}
          </EmptyState>
        ) : (
          <>
            <Table
              caption={`Items on invoice ${invoice.number}`}
              rows={rows}
              rowKey={(row) => row.key}
              columns={[
                { key: 'date', header: 'Date', className: 'billing-date col-fit', render: (row) => row.date },
                { key: 'what', header: 'Description', className: 'billing-wrap', render: (row) => row.description },
                { key: 'detail', header: 'Detail', render: (row) => row.detail },
                { key: 'amount', header: 'Amount', numeric: true, render: (row) => row.amountText ?? formatMoney(row.amountCents) },
                ...(draft
                  ? [
                      {
                        key: 'remove',
                        className: 'col-fit',
                        header: <span className="visually-hidden">Actions</span>,
                        render: (row: ItemRow) =>
                          row.kind === 'extra' ? (
                            <span className="muted">With its job</span>
                          ) : (
                          <button
                            type="button"
                            className="link"
                            disabled={removing !== null}
                            onClick={() => void remove(row)}
                            aria-label={`Remove ${row.description} from the invoice`}
                          >
                            {removing === row.key ? 'Removing…' : 'Remove'}
                          </button>
                          ),
                      },
                    ]
                  : []),
              ]}
            />
            <div className="billing-invoice-total">
              <span className="billing-invoice-total-label">Total</span>
              <span className="billing-invoice-total-value numeric">{formatMoney(invoice.totalCents)}</span>
            </div>
            <p className="hint billing-total-hint">
              {draft ? (
                <>
                  Fixed when you mark the invoice as sent.
                  <More>Until then it is worked out from the items above.</More>
                </>
              ) : (
                'Fixed when the invoice was marked as sent. It never changes.'
              )}
            </p>
          </>
        )}
      </div>

      {documents && <InvoiceDocument invoiceId={invoice.id} refreshKey={detail} />}

      <ItemPickerDialog
        open={adding}
        caseId={invoice.caseId}
        title="Add items"
        intro={`Tick the items to add to invoice ${invoice.number}.`}
        confirmLabel="Add to invoice"
        busyLabel="Adding…"
        onClose={() => setAdding(false)}
        onConfirm={(selection: ItemSelection) => withReload(async () => {
          const report = await attachItems(invoice.id, selection);
          setAdding(false);
          if (report.problem !== null) setNotice({ tone: 'warning', text: report.problem });
          else if (report.notAdded.length > 0) {
            setNotice({
              tone: 'warning',
              text: `${report.added} ${report.added === 1 ? 'item was' : 'items were'} added. ${report.notAdded.map((item) => item.reason).join(' ')}`,
            });
          } else setNotice(null);
        })}
      />
      <InvoiceLineDialog
        open={addingLine}
        onClose={() => setAddingLine(false)}
        onSave={(input) =>
          withReload(async () => {
            await addInvoiceLine(invoice.id, input);
            setAddingLine(false);
            setNotice(null);
          })
        }
      />
      <MarkPaidDialog
        open={paying}
        invoice={invoice}
        onClose={() => setPaying(false)}
        onSave={(date) =>
          withReload(async () => {
            await markInvoicePaid(invoice.id, date);
            setPaying(false);
            setNotice(null);
          })
        }
      />
      <ConfirmDialog
        open={confirming === 'send'}
        title={`Mark invoice ${invoice.number} as sent?`}
        confirmLabel="Mark as sent"
        onConfirm={() => withReload(async () => {
          await markInvoiceSent(invoice.id);
          setNotice(null);
        })}
        onClose={() => setConfirming(null)}
      >
        <p>
          The total of {formatMoney(detail.itemsTotalCents)} is fixed, and the invoice and everything on it are locked. Do this
          when you send it to {invoice.billToName || 'the client'}.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirming === 'void'}
        title={`Void invoice ${invoice.number}?`}
        confirmLabel="Void invoice"
        destructive
        onConfirm={() => withReload(async () => {
          const result = await voidInvoice(invoice.id, voidOutcome);
          if (result.problem !== null) setNotice({ tone: 'warning', text: result.problem });
          else if (voidOutcome === 'release') {
            setNotice({
              tone: 'info',
              text: (
                <>
                  Invoice {invoice.number} was voided. Its time, expenses and service fees are “Not invoiced yet” again and can go on a
                  new invoice from the{' '}
                  <Link to={caseBilling} className="link">
                    case’s Time &amp; billing tab
                  </Link>
                  .
                </>
              ),
            });
          } else setNotice({ tone: 'info', text: `Invoice ${invoice.number} was voided. Its items stay on it and will not be invoiced again.` });
        })}
        onClose={() => setConfirming(null)}
      >
        <p>
          Use this for an invoice that will not be paid as it stands. It is kept as a record, with its number, dates, total and
          text as sent, and no longer counts as outstanding. It cannot be changed or paid afterwards, and this cannot be undone.
        </p>
        <fieldset className="field billing-void-choice">
          <legend>What should happen to its items?</legend>
          <label className="choice">
            <input
              type="radio"
              name="billing-void-outcome"
              checked={voidOutcome === 'release'}
              onChange={() => setVoidOutcome('release')}
            />
            <span>Void it and make its time, expenses and fees available again, so they can go on a new invoice.</span>
          </label>
          <label className="choice">
            <input type="radio" name="billing-void-outcome" checked={voidOutcome === 'keep'} onChange={() => setVoidOutcome('keep')} />
            <span>Void it and leave its items on it. They will not be invoiced again.</span>
          </label>
        </fieldset>
        {detail.lines.length > 0 && (
          <p className="hint">Lines typed onto this invoice, such as a discount, stay with it either way.</p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirming === 'release'}
        title={`Make the items on invoice ${invoice.number} available for a new invoice?`}
        confirmLabel="Make available again"
        onConfirm={() => withReload(async () => {
          const result = await releaseVoidedInvoiceItems(invoice.id);
          setNotice(
            result.problem !== null
              ? { tone: 'warning', text: result.problem }
              : { tone: 'info', text: 'The items are “Not invoiced yet” again and can go on a new invoice from the case’s Time & billing tab.' },
          );
        })}
        onClose={() => setConfirming(null)}
      >
        <p>
          Its time, expenses and service fees come off this voided invoice and are listed as not invoiced yet on the case. The
          voided invoice keeps its total and its text as sent.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirming === 'delete'}
        title={`Delete draft invoice ${invoice.number}?`}
        confirmLabel="Delete draft"
        destructive
        onConfirm={async () => {
          await deleteDraftInvoice(invoice.id);
          navigate(caseBilling, { replace: true });
        }}
        onClose={() => setConfirming(null)}
      >
        <p>
          Its time, expenses and service fees go back to not invoiced yet on the case, and any lines typed onto it are removed. Nothing
          else is deleted.
        </p>
      </ConfirmDialog>
      <Dialog
        open={copyText !== null}
        onClose={() => setCopyText(null)}
        title="Invoice as text"
        size="large"
        footer={<Button onClick={() => setCopyText(null)}>Close</Button>}
      >
        <p>The text could not be put on the clipboard. Select it below, copy it with Ctrl+C, and paste it into your email.</p>
        <Field label="Invoice text">
          <TextArea value={copyText ?? ''} onChange={() => undefined} readOnly rows={18} className="billing-copy-text" />
        </Field>
      </Dialog>
    </section>
  );
}

function InvoiceDetailsView({ invoice }: { invoice: Invoice }) {
  const notSet = <span className="muted">Not set</span>;
  const rows: [string, ReactNode][] = [
    ['Number', invoice.number],
    ['Invoice date', formatDate(invoice.issueDate)],
    ['Due date', invoice.dueDate ? formatDate(invoice.dueDate) : notSet],
    ['Bill to', invoice.billToName || notSet],
    ['Status', INVOICE_STATUS_LABELS[invoice.status]],
    ...(invoice.paidAt ? ([['Paid on', formatDate(invoice.paidAt)]] as [string, ReactNode][]) : []),
    ...(invoice.voidedAt ? ([['Voided on', formatDateTime(invoice.voidedAt)]] as [string, ReactNode][]) : []),
  ];
  return (
    <Card>
      <dl className="billing-details">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="caps">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {invoice.notes.trim() !== '' && (
        <div className="billing-notes">
          <h2 className="caps">Notes</h2>
          <p>{invoice.notes}</p>
        </div>
      )}
    </Card>
  );
}

interface DetailsFormProps {
  invoice: Invoice;
  onDirtyChange: (dirty: boolean) => void;
  onSave: (input: {
    number: string;
    issueDate: string;
    dueDate: string | null;
    billToContactId: number | null;
    billToName: string;
    notes: string;
  }) => Promise<boolean>;
}

function InvoiceDetailsForm({ invoice, onDirtyChange, onSave }: DetailsFormProps) {
  const initial = {
    number: invoice.number,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate ?? '',
    billToContactId: invoice.billToContactId,
    billToName: invoice.billToName,
    notes: invoice.notes,
  };
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [checked, setChecked] = useState(false);
  const saved = useRef(initial);

  // A reload after saving brings in the stored values.
  useEffect(() => {
    const next = {
      number: invoice.number,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate ?? '',
      billToContactId: invoice.billToContactId,
      billToName: invoice.billToName,
      notes: invoice.notes,
    };
    saved.current = next;
    setForm(next);
  }, [invoice.number, invoice.issueDate, invoice.dueDate, invoice.billToContactId, invoice.billToName, invoice.notes]);

  const dirty = (Object.keys(form) as (keyof typeof form)[]).some((key) => form[key] !== saved.current[key]);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const set = <K extends keyof typeof form>(key: K) => (value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  const numberError = checked && form.number.trim() === '' ? 'Enter an invoice number.' : null;
  const dateError = checked && form.issueDate === '' ? 'Enter the invoice date.' : null;
  const dueError = form.dueDate !== '' && form.issueDate !== '' && form.dueDate < form.issueDate ? 'The due date is before the invoice date.' : null;
  const billToError = checked && form.billToName.trim() === '' ? 'Enter who the invoice is for.' : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (form.number.trim() === '' || form.issueDate === '' || dueError !== null || form.billToName.trim() === '') return;
    setSaving(true);
    await onSave({ ...form, dueDate: form.dueDate === '' ? null : form.dueDate });
    setSaving(false);
  }

  return (
    <form className="card form" onSubmit={(event) => void save(event)} noValidate>
      <FieldRow>
        <Field label="Invoice number" required error={numberError}>
          <TextInput value={form.number} onChange={set('number')} maxLength={MAX_NUMBER_LENGTH} />
        </Field>
        <Field label="Invoice date" required error={dateError}>
          <DateInput value={form.issueDate} onChange={set('issueDate')} />
        </Field>
        <Field label="Due date" error={dueError} hint="Leave empty if there is none.">
          <DateInput value={form.dueDate} onChange={set('dueDate')} />
        </Field>
      </FieldRow>
      <FieldRow>
        <ContactPicker
          label="Bill-to contact"
          value={form.billToContactId}
          onChange={(contact) =>
            setForm((current) => ({
              ...current,
              billToContactId: contact?.id ?? null,
              billToName: contact ? contact.name : current.billToName,
            }))
          }
          hint="Their address goes on the invoice text."
        />
        <Field label="Bill-to name" required error={billToError} hint="As it should appear on the invoice.">
          <TextInput value={form.billToName} onChange={set('billToName')} maxLength={MAX_NAME_LENGTH} />
        </Field>
      </FieldRow>
      <Field label="Notes" hint="Shown at the end of the invoice, for example how to pay.">
        <TextArea value={form.notes} onChange={set('notes')} rows={3} maxLength={MAX_NOTES_LENGTH} />
      </Field>
      <div className="actions">
        <Button type="submit" variant="secondary" busy={saving} busyLabel="Saving…" disabled={!dirty}>
          Save details
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setForm(saved.current)}>
            Undo changes
          </Button>
        )}
      </div>
    </form>
  );
}

function InvoiceLineDialog({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (input: { description: string; amountCents: number }) => Promise<void>;
}) {
  const [description, setDescription] = useState('');
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDescription('');
    setAmountCents(null);
    setChecked(false);
    setSaveError(null);
  }, [open]);

  const amountError =
    amountCents === null || amountCents === 0
      ? 'Enter an amount. Use a minus sign for a discount, like -25.00.'
      : Math.abs(amountCents) > MAX_AMOUNT_CENTS
        ? `The amount is more than ${formatMoney(MAX_AMOUNT_CENTS)} either way. Check the amount.`
        : null;
  const descriptionError = checked && description.trim() === '' ? 'Describe the line, for example “Courtesy discount”.' : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (amountError !== null || amountCents === null || description.trim() === '') return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({ description, amountCents });
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add line"
      size="small"
      footer={
        <>
          <Button variant="primary" type="submit" form="billing-line-form" busy={saving} busyLabel="Adding…">
            Add line
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="billing-line-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError && (
          <Callout tone="warning">
            <p>The line was not added. {saveError}</p>
          </Callout>
        )}
        <Field label="Description" required error={descriptionError}>
          <TextInput value={description} onChange={setDescription} maxLength={MAX_DESCRIPTION_LENGTH} />
        </Field>
        <Field label="Amount" required error={checked ? amountError : null} hint="A one-off charge, or a discount with a minus sign, like -25.00.">
          <MoneyInput value={amountCents} onChange={setAmountCents} allowNegative />
        </Field>
      </form>
    </Dialog>
  );
}

function MarkPaidDialog({
  open,
  invoice,
  onClose,
  onSave,
}: {
  open: boolean;
  invoice: Invoice;
  onClose: () => void;
  onSave: (date: string) => Promise<void>;
}) {
  const [date, setDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDate(todayIso());
    setSaveError(null);
  }, [open]);

  const dateError = date === '' ? 'Enter the date it was paid.' : date < invoice.issueDate ? 'The payment date is before the invoice date.' : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (dateError !== null) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(date);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Mark invoice ${invoice.number} as paid`}
      size="small"
      footer={
        <>
          <Button variant="primary" type="submit" form="billing-paid-form" busy={saving} busyLabel="Saving…" disabled={dateError !== null}>
            Mark as paid
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="billing-paid-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError && (
          <Callout tone="warning">
            <p>The payment was not recorded. {saveError}</p>
          </Callout>
        )}
        <p>Record that {formatMoney(invoice.totalCents)} was paid in full.</p>
        <Field label="Date paid" required error={dateError}>
          <DateInput value={date} onChange={setDate} />
        </Field>
      </form>
    </Dialog>
  );
}
