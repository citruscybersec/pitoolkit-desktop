import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { listCaseChoices } from '../../shared/cases';
import { Button, Callout, DateInput, Dialog, Field, FieldRow, Select, TextArea, TextInput } from '../../ui';
import {
  eventProblems,
  hasProblems,
  MAX_LOCATION_LENGTH,
  MAX_NOTES_LENGTH,
  MAX_TITLE_LENGTH,
  normaliseTime,
  OWN_EVENT_KIND_LABELS,
  OWN_EVENT_KINDS,
  type EventProblems,
  type OwnEventKind,
} from './logic';
import { createOwnEvent, getOwnEvent, updateOwnEvent } from './repo';

const KIND_OPTIONS = OWN_EVENT_KINDS.map((value) => ({ value, label: OWN_EVENT_KIND_LABELS[value] }));

/** Adds an event of the PI's own, or edits one (`eventId`). */
export function EventDialog({
  eventId,
  defaultDate,
  onClose,
  onSaved,
  onGone,
}: {
  eventId: number | null;
  defaultDate: string;
  onClose: () => void;
  onSaved: (date: string) => void;
  onGone: () => void;
}) {
  const [ready, setReady] = useState(eventId === null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<OwnEventKind>('event');
  const [date, setDate] = useState(defaultDate);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [caseId, setCaseId] = useState('');
  const [cases, setCases] = useState<{ value: string; label: string }[]>([]);
  const [casesError, setCasesError] = useState(false);
  const [problems, setProblems] = useState<EventProblems>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listCaseChoices()
      .then((all) => {
        if (!cancelled) setCases(all.filter((c) => c.status !== 'closed').map((c) => ({ value: String(c.id), label: c.title })));
      })
      .catch((error: unknown) => {
        console.error('Cases could not be loaded for the event form.', error);
        if (!cancelled) setCasesError(true);
      });
    if (eventId !== null) {
      getOwnEvent(eventId)
        .then((row) => {
          if (cancelled) return;
          if (!row) {
            onGone();
            return;
          }
          setTitle(row.title);
          setKind(row.kind);
          setDate(row.eventDate);
          setStart(row.startTime ?? '');
          setEnd(row.endTime ?? '');
          setLocation(row.location);
          setNotes(row.notes);
          setCaseId(row.caseId === null ? '' : String(row.caseId));
          setReady(true);
        })
        .catch((error: unknown) => {
          if (!cancelled) setSaveError(`The event could not be loaded. ${errorMessage(error)}`);
        });
    }
    return () => {
      cancelled = true;
    };
    // Loaded once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A case that is closed now still shows by name when an old event points at it.
  const caseOptions = caseId !== '' && !cases.some((c) => c.value === caseId) ? [...cases, { value: caseId, label: `Case ${caseId}` }] : cases;

  async function save(event: FormEvent) {
    event.preventDefault();
    const input = {
      caseId: caseId === '' ? null : Number(caseId),
      title,
      kind,
      eventDate: date,
      startTime: normaliseTime(start) === '' ? null : normaliseTime(start),
      endTime: normaliseTime(end) === '' ? null : normaliseTime(end),
      location,
      notes,
    };
    const found = eventProblems(input);
    setProblems(found);
    if (hasProblems(found)) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (eventId !== null) await updateOwnEvent(eventId, input);
      else await createOwnEvent(input);
      onSaved(date);
    } catch (error) {
      const message = errorMessage(error);
      if (eventId !== null && message.includes('no longer exists')) onGone();
      else setSaveError(`The event was not saved. ${message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={eventId === null ? 'Add event' : 'Edit event'}
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form="calendar-event-form" busy={saving} busyLabel="Saving…" disabled={!ready}>
            Save event
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      {!ready && saveError === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <form id="calendar-event-form" onSubmit={(event) => void save(event)} noValidate>
          {saveError !== null && (
            <Callout tone="warning">
              <p>{saveError}</p>
            </Callout>
          )}
          <Field label="Title" required error={problems.title ?? null}>
            <TextInput value={title} onChange={setTitle} maxLength={MAX_TITLE_LENGTH + 50} autoFocus />
          </Field>
          <FieldRow>
            <Field label="Kind">
              <Select value={kind} onChange={(value) => setKind(value as OwnEventKind)} options={KIND_OPTIONS} />
            </Field>
            <Field label="Date" required error={problems.eventDate ?? null}>
              <DateInput value={date} onChange={setDate} />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Start time" hint="Leave empty for an all-day event." error={problems.startTime ?? null}>
              <TextInput type="text" value={start} onChange={setStart} placeholder="09:30" maxLength={5} />
            </Field>
            <Field label="End time" error={problems.endTime ?? null}>
              <TextInput type="text" value={end} onChange={setEnd} placeholder="10:30" maxLength={5} />
            </Field>
          </FieldRow>
          <Field label="Location" error={problems.location ?? null}>
            <TextInput value={location} onChange={setLocation} maxLength={MAX_LOCATION_LENGTH + 50} />
          </Field>
          <Field
            label="Case"
            hint={casesError ? 'The case list could not be loaded, so a case cannot be chosen now.' : 'Optional.'}
          >
            <Select value={caseId} onChange={setCaseId} options={caseOptions} placeholder="No case" disabled={casesError} />
          </Field>
          <Field label="Notes" error={problems.notes ?? null}>
            <TextArea value={notes} onChange={setNotes} rows={3} maxLength={MAX_NOTES_LENGTH + 500} />
          </Field>
        </form>
      )}
    </Dialog>
  );
}
