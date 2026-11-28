// Adding or editing one attempt at service.

import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { nowLocalIso } from '../../lib/format';
import { Button, Callout, DateTimeInput, Dialog, Field, FieldRow, Select, TextArea } from '../../ui';
import {
  ServiceAttemptMissingError,
  ServiceJobMissingError,
  addAttempt,
  updateAttempt,
  type ServiceAttempt,
  type ServiceJob,
} from './repo';
import {
  ATTEMPT_OUTCOMES,
  ATTEMPT_OUTCOME_LABELS,
  attemptProblems,
  type AttemptInput,
  type AttemptOutcome,
  type Problems,
} from './rules';

export interface AttemptDialogProps {
  open: boolean;
  job: ServiceJob;
  /** The attempt being edited; omit to add one. */
  attempt?: ServiceAttempt;
  onClose: () => void;
  onSaved: (attempt: ServiceAttempt) => void;
  onJobMissing: () => void;
  /** The attempt was deleted elsewhere: the list should be reloaded. */
  onAttemptMissing: (message: string) => void;
}

const FORM_ID = 'service-attempt-form';
const OUTCOME_OPTIONS = ATTEMPT_OUTCOMES.map((value) => ({ value, label: ATTEMPT_OUTCOME_LABELS[value] }));

export function AttemptDialog({ open, job, attempt, onClose, onSaved, onJobMissing, onAttemptMissing }: AttemptDialogProps) {
  const [attemptedAt, setAttemptedAt] = useState('');
  const [address, setAddress] = useState('');
  const [outcome, setOutcome] = useState<AttemptOutcome>('no_answer');
  const [notes, setNotes] = useState('');
  const [problems, setProblems] = useState<Problems<AttemptInput>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAttemptedAt(attempt?.attemptedAt ?? nowLocalIso());
    setAddress(attempt?.address ?? job.serviceAddress);
    setOutcome(attempt?.outcome ?? 'no_answer');
    setNotes(attempt?.notes ?? '');
    setProblems({});
    setSaveError(null);
    setSaving(false);
    // Only when the dialog opens: a reload of the job behind it must not wipe what is being typed.
  }, [open, attempt]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const input: AttemptInput = { attemptedAt, address, outcome, notes };
    const found = attemptProblems(input);
    setProblems(found);
    setSaveError(null);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const saved = attempt ? await updateAttempt(attempt.id, input) : await addAttempt(job.id, input);
      setSaving(false);
      onSaved(saved);
    } catch (error) {
      setSaving(false);
      if (error instanceof ServiceJobMissingError) onJobMissing();
      else if (error instanceof ServiceAttemptMissingError) onAttemptMissing(error.message);
      else setSaveError(errorMessage(error));
    }
  }

  const leadsToService = outcome === 'served' && job.status === 'open' && attempt === undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={attempt ? `Edit attempt ${attempt.number}` : 'Add attempt'}
      footer={
        <>
          <Button variant="primary" type="submit" form={FORM_ID} busy={saving} busyLabel="Saving…">
            {leadsToService ? 'Save and record service' : attempt ? 'Save changes' : 'Add attempt'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="service-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError !== null && (
          <Callout tone="warning">
            <p>The attempt was not saved. {saveError}</p>
          </Callout>
        )}
        <FieldRow>
          <Field label="Date and time" required error={problems.attemptedAt}>
            <DateTimeInput value={attemptedAt} onChange={setAttemptedAt} disabled={saving} />
          </Field>
          <Field label="Outcome" required error={problems.outcome}>
            <Select
              value={outcome}
              onChange={(value) => setOutcome(value as AttemptOutcome)}
              options={OUTCOME_OPTIONS}
              disabled={saving}
            />
          </Field>
        </FieldRow>
        <Field label="Address" error={problems.address}>
          <TextArea value={address} onChange={setAddress} rows={2} disabled={saving} />
        </Field>
        <Field label="Notes" error={problems.notes} hint="What you saw and who you spoke to.">
          <TextArea value={notes} onChange={setNotes} rows={3} disabled={saving} />
        </Field>
        {leadsToService && (
          <p className="hint">After saving, the service form opens with this time and address filled in.</p>
        )}
        {outcome === 'served' && attempt === undefined && job.status !== 'open' && (
          <p className="hint">This job is not open, so the attempt is saved on its own. Reopen the job to record service.</p>
        )}
      </form>
    </Dialog>
  );
}
