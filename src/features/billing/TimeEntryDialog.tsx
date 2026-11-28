import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatDate, formatMinutes, formatMoney, todayIso } from '../../lib/format';
import { Button, Callout, Checkbox, DateInput, Dialog, Field, FieldRow, MoneyInput, More, TextInput } from '../../ui';
import { MAX_RATE_CENTS, timeAmountCents } from './amounts';
import { DURATION_HINT, durationInputText, parseDuration } from './duration';
import { createTimeEntry, listMatchingTimeEntries, MAX_DESCRIPTION_LENGTH, updateTimeEntry, type TimeEntry } from './repo';

interface Props {
  open: boolean;
  caseId: number;
  /** The entry to edit, or null to add one. */
  entry: TimeEntry | null;
  /** The default hourly rate from Settings, or null if it has never been set. */
  defaultRateCents: number | null;
  onClose: () => void;
  onSaved: () => void;
  /**
   * For a new entry made from other work (a surveillance session): what the
   * boxes start with. The PI can change everything before saving. The
   * dialog then also says if the case already has time on that date for
   * that length, so the same work is not added twice by accident.
   */
  initial?: { workDate: string; minutes: number; description: string };
}

export function TimeEntryDialog({ open, caseId, entry, defaultRateCents, onClose, onSaved, initial }: Props) {
  const [workDate, setWorkDate] = useState('');
  const [duration, setDuration] = useState('');
  const [description, setDescription] = useState('');
  const [rateCents, setRateCents] = useState<number | null>(null);
  const [billable, setBillable] = useState(true);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [matches, setMatches] = useState<TimeEntry[]>([]);
  const prefilled = !entry && initial !== undefined;

  useEffect(() => {
    if (!open) return;
    const start = entry ? null : initial;
    setWorkDate(entry?.workDate ?? start?.workDate ?? todayIso());
    setDuration(entry ? durationInputText(entry.minutes) : start ? durationInputText(start.minutes) : '');
    setDescription(entry?.description ?? start?.description ?? '');
    setRateCents(entry ? entry.rateCents : defaultRateCents);
    setBillable(entry?.billable ?? true);
    setChecked(false);
    setSaveError(null);
    setMatches([]);
    // `initial` is read when the dialog opens; a new object on each render must not reset what the PI typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entry, defaultRateCents]);

  const parsed = parseDuration(duration);
  const parsedMinutes = parsed.ok ? parsed.minutes : null;

  // Time already on the case for the same date and length, which this may repeat.
  useEffect(() => {
    if (!open || !prefilled || parsedMinutes === null || workDate === '') {
      setMatches([]);
      return;
    }
    let current = true;
    listMatchingTimeEntries(caseId, workDate, parsedMinutes).then(
      (found) => current && setMatches(found),
      (error: unknown) => {
        // The warning is a courtesy; without it the time can still be saved.
        console.error('Matching time entries could not be read.', error);
        if (current) setMatches([]);
      },
    );
    return () => {
      current = false;
    };
  }, [open, prefilled, caseId, workDate, parsedMinutes]);
  const durationError = checked && !parsed.ok ? parsed.message : null;
  const rateError =
    checked && rateCents === null
      ? 'Enter the hourly rate, like 85.00. Enter 0 for work you do not charge for.'
      : rateCents !== null && rateCents > MAX_RATE_CENTS
        ? `The hourly rate is more than ${formatMoney(MAX_RATE_CENTS)}. Check the amount.`
        : null;
  const dateError = checked && workDate === '' ? 'Enter the date of the work.' : null;
  const descriptionError = checked && description.trim() === '' ? 'Describe the work, for example “Surveillance at the subject’s home”.' : null;

  const amountText =
    parsed.ok && rateCents !== null && rateCents <= MAX_RATE_CENTS
      ? `${formatMinutes(parsed.minutes)} at ${formatMoney(rateCents)} an hour = ${formatMoney(timeAmountCents(parsed.minutes, rateCents))}`
      : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!parsed.ok || rateCents === null || rateCents > MAX_RATE_CENTS || workDate === '' || description.trim() === '') return;
    setSaving(true);
    setSaveError(null);
    try {
      const input = { workDate, minutes: parsed.minutes, description, rateCents, billable };
      if (entry) await updateTimeEntry(entry.id, input);
      else await createTimeEntry(caseId, input);
      onSaved();
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const rateHint =
    rateCents === 0
      ? 'A rate of 0 records the time without charging for it.'
      : defaultRateCents === null && !entry
        ? 'No default rate is set. You can set one in Settings.'
        : undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={entry ? 'Edit time' : 'Add time'}
      footer={
        <>
          <Button variant="primary" type="submit" form="billing-time-form" busy={saving} busyLabel="Saving…">
            {entry ? 'Save changes' : matches.length > 0 ? 'Add time anyway' : 'Add time'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="billing-time-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError && (
          <Callout tone="warning">
            <p>The time was not saved. {saveError}</p>
          </Callout>
        )}
        {matches.length > 0 && (
          <Callout tone="warning">
            <p className="billing-matches">
              This case already has {matches.length === 1 ? 'time' : `${matches.length} time entries`} on{' '}
              {formatDate(workDate)} for {formatMinutes(matches[0].minutes)}:{' '}
              {matches.map((match, index) => (
                <span key={match.id}>
                  {index > 0 && ', '}“{match.description}”
                </span>
              ))}
              . If that is this same work, cancel so it is not added twice.
            </p>
          </Callout>
        )}
        {prefilled && matches.length === 0 && (
          <p className="hint">Filled in for you. Check each box before you add the time.</p>
        )}
        <FieldRow>
          <Field label="Date" required error={dateError}>
            <DateInput value={workDate} onChange={setWorkDate} />
          </Field>
          <Field
            label="Time spent"
            required
            error={durationError}
            hint={parsed.ok && duration.trim() !== '' ? `Saved as ${formatMinutes(parsed.minutes)}` : DURATION_HINT}
          >
            <TextInput value={duration} onChange={setDuration} onBlur={() => duration.trim() !== '' && setChecked(true)} />
          </Field>
        </FieldRow>
        <Field label="Description" required error={descriptionError}>
          <TextInput value={description} onChange={setDescription} maxLength={MAX_DESCRIPTION_LENGTH} />
        </Field>
        <Field label="Hourly rate" required error={rateError} hint={rateHint}>
          <MoneyInput value={rateCents} onChange={setRateCents} />
        </Field>
        <Checkbox
          label="Billable"
          checked={billable}
          onChange={setBillable}
          hint={
            entry?.invoiceId !== null && entry?.invoiceId !== undefined
              ? `This time is on draft invoice ${entry.invoiceNumber ?? ''}. Remove it from the invoice to mark it as not billable.`
              : (
                  <>
                    Untick for work you record but do not charge for.
                    <More>Billable time shows as “Not invoiced yet” until you put it on an invoice.</More>
                  </>
                )
          }
        />
        <p className="billing-preview" aria-live="polite">
          {amountText ? <>Amount: {amountText}</> : <span className="muted">The amount appears here once the time and rate are filled in.</span>}
        </p>
      </form>
    </Dialog>
  );
}
