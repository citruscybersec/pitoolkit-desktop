import { useEffect, useState, type FormEvent } from 'react';

import { saveFailureMessage } from '../../lib/errors';
import { CASE_STATUS_LABELS, CASE_STATUSES, countOpenTasks, updateCase, type CaseRecord, type CaseStatus } from '../../shared/cases';
import { Button, Dialog, Field, More, Select, TextInput } from '../../ui';
import { CaseDetailsFields, CaseSummaryField, type CaseDetailsValues } from './CaseDetailsFields';
import { closedAtFor } from './caseRules';

const STATUS_OPTIONS = CASE_STATUSES.map((value) => ({ value, label: CASE_STATUS_LABELS[value] }));

function valuesOf(record: CaseRecord): CaseDetailsValues {
  return {
    caseType: record.caseType,
    services: record.services,
    clientContactId: record.clientContactId,
    clientReference: record.clientReference,
    jurisState: record.jurisState,
    jurisCounty: record.jurisCounty,
    jurisCourt: record.jurisCourt,
    courtCaseNumber: record.courtCaseNumber,
    dueDate: record.dueDate ?? '',
  };
}

/**
 * Edits every detail of a case. The old free-text client and jurisdiction
 * (test build 0.1.0) are never written here, so they survive an edit.
 */
export function EditCaseDialog({ record, open, onClose }: { record: CaseRecord; open: boolean; onClose: () => void }) {
  const [title, setTitle] = useState(record.title);
  const [status, setStatus] = useState<CaseStatus>(record.status);
  const [summary, setSummary] = useState(record.summary);
  const [details, setDetails] = useState(() => valuesOf(record));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Shown before the case is closed, so tasks do not vanish from Today without a word.
  const [openTasks, setOpenTasks] = useState(0);
  useEffect(() => {
    if (!open) return;
    let current = true;
    countOpenTasks(record.id).then(
      (count) => {
        if (current) setOpenTasks(count);
      },
      () => {
        // The note is a courtesy; without the count the case can still be saved.
        if (current) setOpenTasks(0);
      },
    );
    return () => {
      current = false;
    };
  }, [open, record.id]);

  // Start from the saved case each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setTitle(record.title);
    setStatus(record.status);
    setSummary(record.summary);
    setDetails(valuesOf(record));
    setError(null);
    // Only when opening: a refresh of the record while typing must not erase the PI's changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (title.trim() === '') {
      setError('Enter a title for the case.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateCase(record.id, {
        title,
        status,
        summary,
        ...details,
        closedAt: closedAtFor(record, status),
      });
      onClose();
    } catch (caught) {
      setError(saveFailureMessage('The changes were not saved.', caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose()}
      title="Edit case details"
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form="case-edit-form" busy={saving} busyLabel="Saving…">
            Save changes
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="case-edit-form" onSubmit={(event) => void save(event)} noValidate>
        <Field label="Case title" required>
          <TextInput value={title} onChange={setTitle} maxLength={200} disabled={saving} />
        </Field>
        <CaseDetailsFields
          values={details}
          onChange={setDetails}
          disabled={saving}
          legacyClient={record.client}
          legacyJurisdiction={record.jurisdiction}
        >
          <Field label="Status">
            <Select value={status} onChange={(value) => setStatus(value as CaseStatus)} options={STATUS_OPTIONS} disabled={saving} />
          </Field>
        </CaseDetailsFields>
        {status === 'closed' && record.status !== 'closed' && openTasks > 0 && (
          <p className="callout callout-info" role="status">
            This case has {openTasks === 1 ? '1 task that is not done' : `${openTasks} tasks that are not done`}. Once the
            case is closed, {openTasks === 1 ? 'it no longer shows' : 'they no longer show'} on Today or the calendar.
            <More>You can still see {openTasks === 1 ? 'it' : 'them'} on the case’s Tasks tab.</More>
          </p>
        )}
        <CaseSummaryField value={summary} onChange={setSummary} disabled={saving} />
        {error !== null && (
          <p className="callout callout-warning" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
