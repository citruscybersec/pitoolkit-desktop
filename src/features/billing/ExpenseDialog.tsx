import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatMoney, todayIso } from '../../lib/format';
import { Button, Callout, Checkbox, DateInput, Dialog, Field, FieldRow, MoneyInput, More, TextInput } from '../../ui';
import { MAX_AMOUNT_CENTS } from './amounts';
import { createExpense, MAX_DESCRIPTION_LENGTH, updateExpense, type Expense } from './repo';

interface Props {
  open: boolean;
  caseId: number;
  /** The expense to edit, or null to add one. */
  expense: Expense | null;
  onClose: () => void;
  onSaved: () => void;
  /** For a new expense: the description to start with, such as who a cost was for. */
  initialDescription?: string;
}

export function ExpenseDialog({ open, caseId, expense, onClose, onSaved, initialDescription = '' }: Props) {
  const [expenseDate, setExpenseDate] = useState('');
  const [description, setDescription] = useState('');
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const [billable, setBillable] = useState(true);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setExpenseDate(expense?.expenseDate ?? todayIso());
    setDescription(expense?.description ?? initialDescription);
    setAmountCents(expense?.amountCents ?? null);
    setBillable(expense?.billable ?? true);
    setChecked(false);
    setSaveError(null);
    // Only when it opens: the starting text must not replace what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, expense]);

  const amountProblem =
    amountCents === null || amountCents <= 0
      ? 'Enter the amount, like 12.50. It must be more than zero.'
      : amountCents > MAX_AMOUNT_CENTS
        ? `The amount is more than ${formatMoney(MAX_AMOUNT_CENTS)}. Check the amount.`
        : null;
  const dateError = checked && expenseDate === '' ? 'Enter the date of the expense.' : null;
  const descriptionError = checked && description.trim() === '' ? 'Describe the expense, for example “Court filing fee”.' : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (amountProblem !== null || amountCents === null || expenseDate === '' || description.trim() === '') return;
    setSaving(true);
    setSaveError(null);
    try {
      const input = { expenseDate, description, amountCents, billable };
      if (expense) await updateExpense(expense.id, input);
      else await createExpense(caseId, input);
      onSaved();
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
      title={expense ? 'Edit expense' : 'Add expense'}
      footer={
        <>
          <Button variant="primary" type="submit" form="billing-expense-form" busy={saving} busyLabel="Saving…">
            {expense ? 'Save changes' : 'Add expense'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="billing-expense-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError && (
          <Callout tone="warning">
            <p>The expense was not saved. {saveError}</p>
          </Callout>
        )}
        <FieldRow>
          <Field label="Date" required error={dateError}>
            <DateInput value={expenseDate} onChange={setExpenseDate} />
          </Field>
          <Field label="Amount" required error={checked ? amountProblem : null}>
            <MoneyInput value={amountCents} onChange={setAmountCents} />
          </Field>
        </FieldRow>
        <Field label="Description" required error={descriptionError}>
          <TextInput value={description} onChange={setDescription} maxLength={MAX_DESCRIPTION_LENGTH} />
        </Field>
        <Checkbox
          label="Billable"
          checked={billable}
          onChange={setBillable}
          hint={
            expense?.invoiceId !== null && expense?.invoiceId !== undefined
              ? `This expense is on draft invoice ${expense.invoiceNumber ?? ''}. Remove it from the invoice to mark it as not billable.`
              : (
                  <>
                    Untick for costs you do not pass on to the client.
                    <More>A billable cost shows as “Not invoiced yet” until you put it on an invoice.</More>
                  </>
                )
          }
        />
      </form>
    </Dialog>
  );
}
