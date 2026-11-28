import { useEffect, useRef, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { nowLocalIso } from '../../lib/format';
import { Button, Callout, Field, Select, TextInput } from '../../ui';
import { addDays, dateOf, entryDateTime, longDate, parseTime, suggestedEntryTime, timeOf } from './logic';
import { LIMITS, addEntry, type SessionEntry, type SurveillanceSession } from './repo';

interface Props {
  session: SurveillanceSession;
  entries: readonly SessionEntry[];
  onAdded: (entry: SessionEntry) => void;
}

const currentTime = () => timeOf(nowLocalIso());

function focusBox(form: HTMLFormElement | null, which: 'time' | 'observation') {
  form?.querySelector<HTMLInputElement>(`.surveillance-${which}-field input`)?.focus();
}

/**
 * The row at the bottom of the log: time, observation, optional location.
 * Enter adds the entry and puts the cursor back in the observation box. If
 * saving fails, nothing the investigator typed is cleared.
 */
export function QuickAdd({ session, entries, onAdded }: Props) {
  // A session happening now starts on the clock; one written up later starts just after its last entry.
  const startTime = (list: readonly SessionEntry[]) => suggestedEntryTime(session, list, nowLocalIso()) ?? currentTime();
  const followsClock = suggestedEntryTime(session, entries, nowLocalIso()) === null;
  const [time, setTime] = useState(() => startTime(entries));
  const [timeTouched, setTimeTouched] = useState(false);
  const [observation, setObservation] = useState('');
  const [location, setLocation] = useState('');
  // The date the investigator picked for this entry, when the time could be on either day; '' follows the rule.
  const [chosenDate, setChosenDate] = useState('');
  const [timeProblem, setTimeProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const saving = useRef(false);

  // Until the time has been changed by hand, keep it on the clock, for a session happening now.
  useEffect(() => {
    if (timeTouched || !followsClock) return;
    const timer = window.setInterval(() => setTime(currentTime()), 15000);
    return () => window.clearInterval(timer);
  }, [timeTouched, followsClock]);

  // When the session's times change (it was edited), start again from them, unless a time was typed.
  const sessionTimes = `${session.sessionDate}|${session.startedAt ?? ''}|${session.endedAt ?? ''}`;
  const lastTimes = useRef(sessionTimes);
  useEffect(() => {
    if (lastTimes.current === sessionTimes) return;
    lastTimes.current = sessionTimes;
    if (!timeTouched) setTime(startTime(entries));
    // Only when the session's own times change; `entries` are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionTimes]);

  const nextDate = addDays(session.sessionDate, 1);
  const hasNextDayEntry = entries.some((entry) => dateOf(entry.occurredAt) === nextDate);
  const parsed = parseTime(time);

  /** Where an entry at `typed` goes: the rule's date, unless the investigator chose the other day. */
  function placeEntry(typed: string) {
    const rule = entryDateTime({
      sessionDate: session.sessionDate, startedAt: session.startedAt, endedAt: session.endedAt,
      time: typed, now: nowLocalIso(), hasNextDayEntry,
    });
    const date = rule.ambiguous && chosenDate !== '' ? chosenDate : dateOf(rule.occurredAt);
    return { ...rule, occurredAt: `${date}T${typed}`, date };
  }
  const target = parsed ? placeEntry(parsed) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving.current) return;
    const typedTime = parseTime(time);
    if (typedTime === null) {
      setTimeProblem('Enter a time like 21:30.');
      focusBox(formRef.current, 'time');
      return;
    }
    if (observation.trim() === '') {
      focusBox(formRef.current, 'observation');
      return;
    }
    setTimeProblem(null);
    const { occurredAt } = placeEntry(typedTime);
    const submitted = observation;
    const submittedLocation = location;
    saving.current = true;
    try {
      const entry = await addEntry({ sessionId: session.id, occurredAt, observation: submitted, location: submittedLocation });
      setSaveError(null);
      // Clear only what was saved; anything typed while it saved is kept.
      setObservation((current) => (current === submitted ? '' : current));
      setLocation((current) => (current === submittedLocation ? '' : current));
      setTime(startTime([...entries, entry]));
      setTimeTouched(false);
      setChosenDate('');
      onAdded(entry);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      saving.current = false;
      focusBox(formRef.current, 'observation');
    }
  }

  return (
    <form ref={formRef} className="card surveillance-quickadd" onSubmit={(event) => void submit(event)} noValidate>
      <h2 className="visually-hidden">Add an entry</h2>
      {saveError && (
        <Callout tone="warning">
          <p>
            The entry was not saved, and what you typed is still in the boxes. {saveError} Press Enter to try again.
          </p>
        </Callout>
      )}
      <div className="surveillance-quickadd-row">
        <Field label="Time" error={timeProblem} className="surveillance-time-field">
          <TextInput
            value={time}
            onChange={(value) => {
              setTime(value);
              setTimeTouched(true);
              setChosenDate('');
            }}
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
          />
        </Field>
        <Field label="What you observed" className="surveillance-observation-field">
          <TextInput
            value={observation}
            onChange={setObservation}
            maxLength={LIMITS.observation}
            autoComplete="off"
            autoFocus
          />
        </Field>
        <Field label="Location (optional)" className="surveillance-location-field">
          <TextInput value={location} onChange={setLocation} maxLength={LIMITS.location} autoComplete="off" />
        </Field>
        <Button variant="primary" type="submit">
          Add entry
        </Button>
      </div>
      {target === null ? (
        <p className="hint surveillance-date-note">Type the time as 24-hour time, for example 21:30 or 2130.</p>
      ) : target.ambiguous ? (
        <div className={target.date !== session.sessionDate ? 'surveillance-day-note surveillance-date-choice' : 'surveillance-date-choice'}>
          <p>
            {target.date !== session.sessionDate
              ? `This entry will be dated ${longDate(target.date)}, the day after the session date, ${target.nextDay ? 'because the session ran past midnight' : 'as you chose'}.`
              : `${parsed} is before the session started at ${timeOf(session.startedAt ?? '')}. It will be dated ${longDate(target.date)} and marked as before the start.`}
          </p>
          <Field label="Date of this entry" className="surveillance-date-field">
            <Select
              value={target.date}
              onChange={setChosenDate}
              options={[
                { value: session.sessionDate, label: `${longDate(session.sessionDate)} (before the start)` },
                { value: nextDate, label: `${longDate(nextDate)} (after midnight)` },
              ]}
            />
          </Field>
        </div>
      ) : (
        <p className="hint surveillance-date-note">This entry will be dated {longDate(target.date)}.</p>
      )}
    </form>
  );
}
