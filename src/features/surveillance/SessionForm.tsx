import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { nowLocalIso, todayIso } from '../../lib/format';
import { INVESTIGATOR_NAME, getSetting } from '../../lib/settings';
import { Button, Callout, DateInput, Dialog, Field, FieldRow, TextArea, TextInput } from '../../ui';
import { addDays, endDateTime, isValidDate, longDate, parseTime, timeOf } from './logic';
import {
  LIMITS, SessionMoveIncompleteError, createSession, updateSession, type SurveillanceSession,
} from './repo';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The case a new session belongs to (ignored when editing). */
  caseId: number;
  /** Set to edit this session; leave out to start a new one. */
  session?: SurveillanceSession;
  onSaved: (session: SurveillanceSession) => void;
  /** How many entries the session being edited has, to say what a date change moves. */
  entryCount?: number;
  /** Called when a date change moved the entries but the session itself was not saved. */
  onMoveIncomplete?: (error: SessionMoveIncompleteError) => void;
}

/** The dialog for starting a new session or editing one. */
export function SessionForm({ open, onClose, caseId, session, onSaved, entryCount = 0, onMoveIncomplete }: Props) {
  const [date, setDate] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [subject, setSubject] = useState('');
  const [location, setLocation] = useState('');
  const [investigator, setInvestigator] = useState('');
  const [conditions, setConditions] = useState('');
  const [summary, setSummary] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Each time the dialog opens, start from the session (or from today).
  useEffect(() => {
    if (!open) return;
    setProblems({});
    setSaveError(null);
    setSaving(false);
    if (session) {
      setDate(session.sessionDate);
      setStart(session.startedAt ? timeOf(session.startedAt) : '');
      setEnd(session.endedAt ? timeOf(session.endedAt) : '');
      setSubject(session.subject);
      setLocation(session.location);
      setInvestigator(session.investigator);
      setConditions(session.conditions);
      setSummary(session.summary);
      return;
    }
    const now = nowLocalIso();
    setDate(todayIso());
    setStart(timeOf(now));
    setEnd('');
    setSubject('');
    setLocation('');
    setInvestigator('');
    setConditions('');
    setSummary('');
    let cancelled = false;
    getSetting(INVESTIGATOR_NAME)
      .then((name) => {
        // Fill the name in only if the investigator has not typed one already.
        if (!cancelled && name) setInvestigator((current) => (current === '' ? name : current));
      })
      .catch((error: unknown) => console.error('The investigator name could not be read.', error));
    return () => {
      cancelled = true;
    };
  }, [open, session]);

  const startTime = parseTime(start);
  const endTime = parseTime(end);
  const endsNextDay = isValidDate(date) && startTime !== null && endTime !== null && endTime < startTime;
  // Changing the date of a session moves its start, its end and every entry by the same number of days.
  const moving = session !== undefined && isValidDate(date) && date !== session.sessionDate;
  const entriesText = entryCount === 0 ? '' : ` and its ${entryCount === 1 ? 'entry' : `${entryCount} entries`}`;

  async function save(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!isValidDate(date)) found.date = 'Choose the date of the session.';
    if (start.trim() !== '' && startTime === null) found.start = 'Enter a time like 21:30.';
    if (end.trim() !== '' && endTime === null) found.end = 'Enter a time like 02:15, or leave it empty.';
    setProblems(found);
    if (Object.keys(found).length > 0) return;

    const startedAt = startTime ? `${date}T${startTime}` : null;
    const endedAt = endTime ? endDateTime(date, startTime, endTime) : null;
    setSaving(true);
    setSaveError(null);
    try {
      const fields = {
        sessionDate: date, startedAt, endedAt,
        subject: subject.trim(), location: location.trim(), investigator: investigator.trim(),
        conditions: conditions.trim(), summary: summary.trim(),
      };
      const saved = session ? await updateSession(session.id, fields) : await createSession({ caseId, ...fields });
      onSaved(saved);
    } catch (error) {
      if (error instanceof SessionMoveIncompleteError && onMoveIncomplete) {
        onMoveIncomplete(error);
        return;
      }
      // The dialog stays open with everything as typed.
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={session ? 'Edit session' : 'New surveillance session'}
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form="surveillance-session-form" busy={saving} busyLabel="Saving…">
            {session ? 'Save changes' : 'Start session'}
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <form id="surveillance-session-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError && (
          <Callout tone="warning">
            <p>The session was not saved. {saveError}</p>
          </Callout>
        )}
        <FieldRow>
          <Field label="Date" required error={problems.date}>
            <DateInput value={date} onChange={setDate} />
          </Field>
          <Field label="Start time" hint="24-hour time, for example 21:30" error={problems.start}>
            <TextInput value={start} onChange={setStart} placeholder="HH:MM" inputMode="numeric" autoComplete="off" />
          </Field>
          <Field label="End time" hint="Leave empty while the session is running." error={problems.end}>
            <TextInput value={end} onChange={setEnd} placeholder="HH:MM" inputMode="numeric" autoComplete="off" />
          </Field>
        </FieldRow>
        {endsNextDay && (
          <p className="surveillance-day-note">
            The end time is earlier than the start, so the session ends the next day, {longDate(addDays(date, 1))}.
          </p>
        )}
        {moving && (
          <Callout>
            <p>
              This moves the session{entriesText} from {longDate(session.sessionDate)} to {longDate(date)}. Times of day
              stay as they are{session.endedAt ? ', including the end time' : ''}.
            </p>
          </Callout>
        )}
        <Field label="Subject" hint="Who or what is being watched">
          <TextInput value={subject} onChange={setSubject} maxLength={LIMITS.subject} />
        </Field>
        <FieldRow>
          <Field label="Location">
            <TextInput value={location} onChange={setLocation} maxLength={LIMITS.location} />
          </Field>
          <Field label="Investigator">
            <TextInput value={investigator} onChange={setInvestigator} maxLength={LIMITS.investigator} />
          </Field>
        </FieldRow>
        <Field label="Conditions" hint="Weather, lighting, your vehicle">
          <TextInput value={conditions} onChange={setConditions} maxLength={LIMITS.conditions} />
        </Field>
        <Field label="Summary" hint="Write this when the session is over. It is printed under the log.">
          <TextArea value={summary} onChange={setSummary} rows={4} maxLength={LIMITS.summary} />
        </Field>
      </form>
    </Dialog>
  );
}
