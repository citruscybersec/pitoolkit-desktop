// Recording who was served, when, where and how. Also used to correct the
// record of a job already served.

import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { nowLocalIso } from '../../lib/format';
import { Button, Callout, DateTimeInput, Dialog, Field, FieldRow, Select, TextArea, TextInput } from '../../ui';
import { ServiceJobMissingError, recordService, type ServiceJob } from './repo';
import {
  SERVICE_METHODS,
  SERVICE_METHOD_LABELS,
  serviceRecordProblems,
  serviceRecordWarnings,
  type Problems,
  type ServiceMethod,
  type ServiceRecordInput,
} from './rules';

export interface RecordServiceDialogProps {
  open: boolean;
  job: ServiceJob;
  /** What the form starts with. */
  initial: ServiceRecordInput;
  /** The attempt the time and address were carried over from, if any. */
  carriedFrom?: number;
  onClose: () => void;
  onSaved: (job: ServiceJob) => void;
  onJobMissing: () => void;
}

const FORM_ID = 'service-record-form';
const METHOD_OPTIONS = SERVICE_METHODS.map((value) => ({ value, label: SERVICE_METHOD_LABELS[value] }));

export function RecordServiceDialog({ open, job, initial, carriedFrom, onClose, onSaved, onJobMissing }: RecordServiceDialogProps) {
  const [form, setForm] = useState<ServiceRecordInput>(initial);
  const [problems, setProblems] = useState<Problems<ServiceRecordInput>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(initial);
    setProblems({});
    setSaveError(null);
    setSaving(false);
    // Only when the dialog opens, so a reload behind it does not wipe what is being typed.
  }, [open]);

  const set = <K extends keyof ServiceRecordInput>(key: K) => (value: ServiceRecordInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    const found = serviceRecordProblems(form, job.firstAttemptAt);
    setProblems(found);
    setSaveError(null);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const saved = await recordService(job.id, form);
      setSaving(false);
      onSaved(saved);
    } catch (error) {
      setSaving(false);
      if (error instanceof ServiceJobMissingError) onJobMissing();
      else setSaveError(errorMessage(error));
    }
  }

  const warnings = serviceRecordWarnings(form.servedAt, job.deadline, nowLocalIso());
  const editing = job.status === 'served';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? 'Edit service details' : 'Record service'}
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form={FORM_ID} busy={saving} busyLabel="Saving…">
            {editing ? 'Save changes' : 'Record service'}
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
            <p>Service was not recorded. {saveError}</p>
          </Callout>
        )}
        {carriedFrom !== undefined && (
          <p className="hint service-flush">
            The time and address are carried over from attempt {carriedFrom}. Check them before saving.
          </p>
        )}
        <FieldRow>
          <Field label="Date and time served" required error={problems.servedAt}>
            <DateTimeInput value={form.servedAt} onChange={set('servedAt')} disabled={saving} />
          </Field>
          <Field label="Method" required error={problems.servedMethod}>
            <Select
              value={form.servedMethod}
              onChange={(value) => set('servedMethod')(value as ServiceMethod | '')}
              options={METHOD_OPTIONS}
              placeholder="Choose how the papers were served"
              disabled={saving}
            />
          </Field>
        </FieldRow>
        {warnings.length > 0 && (
          <Callout tone="info">
            {warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </Callout>
        )}
        <FieldRow>
          <Field
            label="Person served"
            error={problems.servedTo}
            hint={
              <button
                type="button"
                className="link"
                disabled={saving}
                onClick={() => set('servedTo')(job.recipientName)}
              >
                Same as the recipient ({job.recipientName})
              </button>
            }
          >
            <TextInput value={form.servedTo} onChange={set('servedTo')} disabled={saving} />
          </Field>
          <Field
            label="Relationship to the recipient"
            error={problems.servedRelationship}
            hint="For example: the recipient, spouse, co-resident, office manager."
          >
            <TextInput value={form.servedRelationship} onChange={set('servedRelationship')} disabled={saving} />
          </Field>
        </FieldRow>
        <Field label="Address where served" error={problems.servedAddress}>
          <TextArea value={form.servedAddress} onChange={set('servedAddress')} rows={2} disabled={saving} />
        </Field>
        <Field
          label="Description of the person served"
          error={problems.servedDescription}
          hint="For example: sex, approximate age, height, weight, hair, and anything distinctive."
        >
          <TextArea value={form.servedDescription} onChange={set('servedDescription')} rows={3} disabled={saving} />
        </Field>
      </form>
    </Dialog>
  );
}
