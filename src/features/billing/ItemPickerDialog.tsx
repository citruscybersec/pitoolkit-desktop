// Choosing which unbilled items go on an invoice: used to create an invoice
// and to add more items to a draft.

import { useCallback, useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatDate, formatMoney } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import { Button, Callout, Checkbox, Dialog } from '../../ui';
import { sumCents } from './amounts';
import { timeWorking } from './invoiceText';
import {
  SERVICE_STATUS_LABELS,
  isBillableServiceFee,
  listExpenses,
  listServiceFees,
  listTimeEntries,
  type Expense,
  type ItemSelection,
  type ServiceFee,
  type TimeEntry,
} from './repo';

interface Props {
  open: boolean;
  caseId: number;
  title: string;
  intro: string;
  confirmLabel: string;
  busyLabel: string;
  onClose: () => void;
  /** Runs the action. If it throws, the message is shown and the dialog stays open. */
  onConfirm: (selection: ItemSelection) => Promise<void>;
}

interface Unbilled {
  time: TimeEntry[];
  expenses: Expense[];
  fees: ServiceFee[];
}

const key = (kind: string, id: number) => `${kind}-${id}`;

export function ItemPickerDialog({ open, caseId, title, intro, confirmLabel, busyLabel, onClose, onConfirm }: Props) {
  const service = useSectionOn('service');
  const [items, setItems] = useState<Unbilled | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setItems(null);
    setLoadError(null);
    try {
      const [time, expenses, fees] = await Promise.all([listTimeEntries(caseId), listExpenses(caseId), listServiceFees(caseId)]);
      // Oldest first reads best on an invoice.
      const unbilled: Unbilled = {
        time: time.filter((entry) => entry.billable && entry.invoiceId === null).reverse(),
        expenses: expenses.filter((expense) => expense.billable && expense.invoiceId === null).reverse(),
        fees: fees.filter(isBillableServiceFee),
      };
      setItems(unbilled);
      setTicked(
        new Set([
          ...unbilled.time.map((entry) => key('time', entry.id)),
          ...unbilled.expenses.map((expense) => key('expense', expense.id)),
          ...unbilled.fees.map((fee) => key('service', fee.id)),
        ]),
      );
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [caseId]);

  useEffect(() => {
    if (!open) return;
    setActionError(null);
    void load();
  }, [open, load]);

  const toggle = (k: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });

  const all = items
    ? [
        ...items.time.map((entry) => ({ k: key('time', entry.id), cents: entry.amountCents })),
        ...items.expenses.map((expense) => ({ k: key('expense', expense.id), cents: expense.amountCents })),
        ...items.fees.map((fee) => ({ k: key('service', fee.id), cents: fee.totalCents })),
      ]
    : [];
  const chosen = all.filter((item) => ticked.has(item.k));
  const chosenTotal = sumCents(chosen.map((item) => item.cents));

  async function confirm() {
    if (!items || chosen.length === 0) return;
    setBusy(true);
    setActionError(null);
    try {
      await onConfirm({
        timeIds: items.time.filter((entry) => ticked.has(key('time', entry.id))).map((entry) => entry.id),
        expenseIds: items.expenses.filter((expense) => ticked.has(key('expense', expense.id))).map((expense) => expense.id),
        serviceJobIds: items.fees.filter((fee) => ticked.has(key('service', fee.id))).map((fee) => fee.id),
      });
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const empty = items !== null && all.length === 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="large"
      footer={
        <>
          {!empty && (
            <Button variant="primary" onClick={() => void confirm()} busy={busy} busyLabel={busyLabel} disabled={chosen.length === 0 || items === null}>
              {confirmLabel}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            {empty ? 'Close' : 'Cancel'}
          </Button>
        </>
      }
    >
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The items not invoiced yet could not be loaded. {loadError}</p>
        </Callout>
      )}
      {actionError !== null && (
        <Callout tone="warning">
          <p>{actionError}</p>
        </Callout>
      )}
      {items === null && loadError === null && <p className="muted">Loading…</p>}
      {empty && (
        <p>
          Nothing on this case is waiting to be invoiced. Record time or an expense first.
          {service && ' Service fees appear here once a service job with a fee is added on the Service of process tab.'}
        </p>
      )}
      {items !== null && !empty && (
        <>
          <p>{intro}</p>
          <div className="actions">
            <Button variant="ghost" onClick={() => setTicked(new Set(all.map((item) => item.k)))}>
              Tick all
            </Button>
            <Button variant="ghost" onClick={() => setTicked(new Set())}>
              Untick all
            </Button>
          </div>
          {items.time.length > 0 && (
            <fieldset className="billing-pick-group">
              <legend>Time</legend>
              {items.time.map((entry) => (
                <Checkbox
                  key={entry.id}
                  checked={ticked.has(key('time', entry.id))}
                  onChange={(on) => toggle(key('time', entry.id), on)}
                  label={
                    <PickLabel
                      text={`${formatDate(entry.workDate)}, ${entry.description}`}
                      detail={timeWorking(entry.minutes, entry.rateCents)}
                      cents={entry.amountCents}
                    />
                  }
                />
              ))}
            </fieldset>
          )}
          {items.expenses.length > 0 && (
            <fieldset className="billing-pick-group">
              <legend>Expenses</legend>
              {items.expenses.map((expense) => (
                <Checkbox
                  key={expense.id}
                  checked={ticked.has(key('expense', expense.id))}
                  onChange={(on) => toggle(key('expense', expense.id), on)}
                  label={<PickLabel text={`${formatDate(expense.expenseDate)}, ${expense.description}`} cents={expense.amountCents} />}
                />
              ))}
            </fieldset>
          )}
          {items.fees.length > 0 && (
            <fieldset className="billing-pick-group">
              <legend>Service fees</legend>
              {items.fees.map((fee) => (
                <Checkbox
                  key={fee.id}
                  checked={ticked.has(key('service', fee.id))}
                  onChange={(on) => toggle(key('service', fee.id), on)}
                  label={
                    <PickLabel
                      text={`Service on ${fee.recipientName}`}
                      detail={[
                        SERVICE_STATUS_LABELS[fee.status] ?? fee.status,
                        ...(fee.extraFees.length > 0 ? [`with ${fee.extraFees.map((extra) => extra.name).join(', ')}`] : []),
                      ].join(' · ')}
                      cents={fee.totalCents}
                    />
                  }
                />
              ))}
            </fieldset>
          )}
          <p className="billing-pick-total" aria-live="polite">
            {chosen.length === 0
              ? 'Nothing is ticked.'
              : `${chosen.length} ${chosen.length === 1 ? 'item' : 'items'} ticked, ${formatMoney(chosenTotal)} in all.`}
          </p>
        </>
      )}
    </Dialog>
  );
}

function PickLabel({ text, detail, cents }: { text: string; detail?: string; cents: number }) {
  return (
    <span className="billing-pick-label">
      <span>
        {text}
        {detail && <span className="muted"> · {detail}</span>}
      </span>
      <span className="numeric">{formatMoney(cents)}</span>
    </span>
  );
}
