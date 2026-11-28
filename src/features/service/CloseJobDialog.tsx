// Closing an open job without service: not served (with the diligence
// shown) or cancelled.

import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { Button, Callout, Dialog, Field, TextArea } from '../../ui';
import { ServiceJobMissingError, cancelJob, markNotServed, type ServiceJob } from './repo';
import { cancelProblem, notServedProblem } from './rules';

export interface CloseJobDialogProps {
  mode: 'not_served' | 'cancelled' | null;
  job: ServiceJob;
  onClose: () => void;
  onSaved: (job: ServiceJob) => void;
  onJobMissing: () => void;
}

const FORM_ID = 'service-close-form';

export function CloseJobDialog({ mode, job, onClose, onSaved, onJobMissing }: CloseJobDialogProps) {
  const [notes, setNotes] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (mode === null) return;
    setNotes(job.outcomeNotes);
    setProblem(null);
    setSaveError(null);
    setSaving(false);
    // Only when the dialog opens.
  }, [mode]);

  const notServed = mode === 'not_served';

  async function save(event: FormEvent) {
    event.preventDefault();
    const found = notServed ? notServedProblem(notes) : cancelProblem(notes);
    setProblem(found);
    setSaveError(null);
    if (found !== null) return;
    setSaving(true);
    try {
      const saved = notServed ? await markNotServed(job.id, notes) : await cancelJob(job.id, notes);
      setSaving(false);
      onSaved(saved);
    } catch (error) {
      setSaving(false);
      if (error instanceof ServiceJobMissingError) onJobMissing();
      else setSaveError(errorMessage(error));
    }
  }

  return (
    <Dialog
      open={mode !== null}
      onClose={onClose}
      title={notServed ? 'Mark as not served' : 'Cancel this job'}
      footer={
        <>
          <Button variant="primary" type="submit" form={FORM_ID} busy={saving} busyLabel="Saving…">
            {notServed ? 'Mark as not served' : 'Cancel job'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Keep it open
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="service-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError !== null && (
          <Callout tone="warning">
            <p>Nothing was changed. {saveError}</p>
          </Callout>
        )}
        <p className="service-flush">
          {notServed
            ? 'Use this when the papers could not be served. The attempts stay on the record, and you can reopen the job later.'
            : 'Use this when the job is no longer needed, for example when the client withdraws it. The attempts stay on the record, and you can reopen the job later.'}
        </p>
        <Field
          label={notServed ? 'Efforts made to serve' : 'Reason (optional)'}
          required={notServed}
          error={problem}
          hint={notServed ? 'The diligence shown: attempts, inquiries with neighbors, database searches and so on.' : undefined}
        >
          <TextArea value={notes} onChange={setNotes} rows={5} disabled={saving} />
        </Field>
      </form>
    </Dialog>
  );
}
