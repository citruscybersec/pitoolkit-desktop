import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { Button, Callout, Dialog, Field, TextInput } from '../../ui';
import { dateOf, endDateTime, longDate, parseTime, timeOf } from './logic';
import { setSessionEnd, type SessionEntry, type SurveillanceSession } from './repo';

interface Props {
  open: boolean;
  session: SurveillanceSession;
  entries: readonly SessionEntry[];
  onClose: () => void;
  onSaved: (endedAt: string) => void;
}

/**
 * Asks for the end time of a session that is being filled in after the day,
 * where "now" would be the wrong end. Says plainly when the end falls on the
 * day after the session date.
 */
export function EndSessionDialog({ open, session, entries, onClose, onSaved }: Props) {
  const [end, setEnd] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Start from the time of the last entry, which is usually close to the end.
  useEffect(() => {
    if (!open) return;
    const last = entries.length > 0 ? entries[entries.length - 1] : null;
    setEnd(last ? timeOf(last.occurredAt) : '');
    setProblem(null);
    setSaveError(null);
    setSaving(false);
  }, [open, entries]);

  const startTime = session.startedAt ? timeOf(session.startedAt) : null;
  const endTime = parseTime(end);
  const endedAt = endTime ? endDateTime(session.sessionDate, startTime, endTime) : null;
  const nextDay = endedAt !== null && dateOf(endedAt) !== session.sessionDate;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (endedAt === null) {
      setProblem('Enter the time the session ended, like 17:30.');
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      await setSessionEnd(session.id, endedAt);
      onSaved(endedAt);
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
      title="When did the session end?"
      footer={
        <>
          <Button variant="primary" type="submit" form="surveillance-end-form" busy={saving} busyLabel="Saving…">
            End session
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <form id="surveillance-end-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError && (
          <Callout tone="warning">
            <p>The end time was not saved. {saveError}</p>
          </Callout>
        )}
        <p>
          This session was on {longDate(session.sessionDate)}
          {startTime ? `, starting at ${startTime}` : ''}. Enter the time it ended rather than the time now.
        </p>
        <Field label="End time" hint="24-hour time, for example 17:30" error={problem}>
          <TextInput value={end} onChange={setEnd} placeholder="HH:MM" inputMode="numeric" autoComplete="off" autoFocus />
        </Field>
        {endedAt !== null && (
          <p className={nextDay ? 'surveillance-day-note' : 'hint'}>
            {nextDay
              ? `${endTime} is earlier than the start, so the session ends the next day, ${longDate(dateOf(endedAt))}.`
              : `The session ends at ${endTime} on ${longDate(dateOf(endedAt))}.`}
          </p>
        )}
      </form>
    </Dialog>
  );
}
