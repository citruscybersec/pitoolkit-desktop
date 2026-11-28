import { useCallback, useEffect, useState } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatMinutes, nowLocalIso, todayIso } from '../../lib/format';
import { getCase, type CaseRecord } from '../../shared/cases';
import {
  Badge, Button, Callout, Card, ConfirmDialog, DateTimeInput, EmptyState, PageHeader, Table, TextInput,
} from '../../ui';
import { useSectionOn } from '../../lib/sections';
import { DEFAULT_HOURLY_RATE_CENTS, getIntegerSetting } from '../../lib/settings';
import { TimeEntryDialog } from '../billing/TimeEntryDialog';
import { SurveillanceLogDocument } from '../documents';
import { EndSessionDialog } from './EndSessionDialog';
import { QuickAdd } from './QuickAdd';
import { SessionForm } from './SessionForm';
import {
  buildLogText, dateOf, isValidDateTime, longDate, noLengthReason, outOfRange, sessionMinutes, sortEntries, timeEntryFromSession,
  timeOf,
} from './logic';
import {
  LIMITS, countLinkedEvidence, deleteEntry, deleteSession, finishSessionMove, getSession, listEntries, setSessionEnd,
  updateEntry, type SessionEntry, type SessionMoveIncompleteError, type SurveillanceSession,
} from './repo';

type Loaded =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'missing' }
  | { state: 'ready'; session: SurveillanceSession; caseRecord: CaseRecord | null; entries: SessionEntry[] };

interface Draft {
  occurredAt: string;
  observation: string;
  location: string;
}

/** One session: its details and its log. */
export function SessionScreen({ sessionId }: { sessionId: string }) {
  const id = /^\d+$/.test(sessionId) ? Number(sessionId) : null;
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [editingSession, setEditingSession] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  // Evidence items linked to the session, counted when the delete dialog opens; null while counting.
  const [linkedEvidence, setLinkedEvidence] = useState<number | null>(null);
  const [askingEnd, setAskingEnd] = useState(false);
  const [unfinishedMove, setUnfinishedMove] = useState<SessionMoveIncompleteError | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>({ occurredAt: '', observation: '', location: '' });
  const [entryError, setEntryError] = useState<string | null>(null);
  const [savingEntry, setSavingEntry] = useState(false);
  const [deletingEntry, setDeletingEntry] = useState<SessionEntry | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copy, setCopy] = useState<{ kind: 'done' } | { kind: 'failed'; text: string } | null>(null);
  // "Add as time": the default hourly rate, read when the dialog opens (null when none is set).
  const [addingTime, setAddingTime] = useState<{ defaultRateCents: number | null } | null>(null);
  const [timeAdded, setTimeAdded] = useState(false);
  // "Add as time" needs Billing, and the log document needs Documents.
  const billing = useSectionOn('billing');
  const documents = useSectionOn('documents');

  const load = useCallback(async () => {
    if (id === null) {
      setLoaded({ state: 'missing' });
      return;
    }
    try {
      const session = await getSession(id);
      if (!session) {
        setLoaded({ state: 'missing' });
        return;
      }
      const [entries, caseRecord] = await Promise.all([
        listEntries(id),
        // The case title is only for the heading and the copied log; a failure here is not fatal.
        getCase(session.caseId).catch((error: unknown) => {
          console.error('The case could not be loaded.', error);
          return null;
        }),
      ]);
      setLoaded({ state: 'ready', session, caseRecord, entries: sortEntries(entries) });
    } catch (error) {
      setLoaded({ state: 'error', message: errorMessage(error) });
    }
  }, [id]);

  useEffect(() => {
    setLoaded({ state: 'loading' });
    setEditingId(null);
    void load();
  }, [load]);

  if (loaded.state === 'loading') {
    return (
      <section>
        <p className="muted">Loading session…</p>
      </section>
    );
  }
  if (loaded.state === 'error') {
    return (
      <section>
        <PageHeader title="Surveillance session" />
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The session could not be loaded. {loaded.message}</p>
        </Callout>
      </section>
    );
  }
  if (loaded.state === 'missing') {
    return (
      <section>
        <PageHeader title="Session not found" back={{ to: '/cases', label: 'Cases' }} />
        <p>This surveillance session no longer exists. It may have been deleted.</p>
      </section>
    );
  }

  const { session, caseRecord, entries } = loaded;
  const caseTitle = caseRecord?.title ?? 'Unknown case';
  const back = { to: `/cases/${session.caseId}/surveillance`, label: caseRecord ? caseRecord.title : 'Case' };
  const setReady = (patch: Partial<{ session: SurveillanceSession; entries: SessionEntry[] }>) =>
    setLoaded((current) => (current.state === 'ready' ? { ...current, ...patch } : current));

  async function endSession() {
    setActionError(null);
    const now = nowLocalIso();
    // A session filled in later, or one whose start is still to come, gets its end typed in, not "now".
    if (session.sessionDate < todayIso() || (session.startedAt !== null && now < session.startedAt)) {
      setAskingEnd(true);
      return;
    }
    try {
      const endedAt = now;
      await setSessionEnd(session.id, endedAt);
      setReady({ session: { ...session, endedAt } });
    } catch (error) {
      setActionError(`The session was not ended. ${errorMessage(error)}`);
    }
  }

  async function startAddingTime() {
    setActionError(null);
    setTimeAdded(false);
    let rate = -1;
    try {
      rate = await getIntegerSetting(DEFAULT_HOURLY_RATE_CENTS, -1);
    } catch (error) {
      // The dialog then asks for the rate.
      console.error('The default hourly rate could not be read.', error);
    }
    setAddingTime({ defaultRateCents: rate >= 0 ? rate : null });
  }

  async function finishMove() {
    if (!unfinishedMove) return;
    setFinishing(true);
    try {
      const saved = await finishSessionMove(unfinishedMove);
      setUnfinishedMove(null);
      setReady({ session: saved });
    } catch (error) {
      setActionError(`The move is still not finished. ${errorMessage(error)}`);
    } finally {
      setFinishing(false);
    }
  }

  function askDelete() {
    setLinkedEvidence(null);
    setDeletingSession(true);
    countLinkedEvidence(session.id)
      .then(setLinkedEvidence)
      .catch((error: unknown) => {
        console.error('The linked evidence could not be counted.', error);
        setLinkedEvidence(-1);
      });
  }

  async function copyLog() {
    const text = buildLogText(caseTitle, session, entries);
    try {
      await navigator.clipboard.writeText(text);
      setCopy({ kind: 'done' });
    } catch {
      // Clipboard not available: show the text so it can be selected and copied by hand.
      setCopy({ kind: 'failed', text });
    }
  }

  function startEdit(entry: SessionEntry) {
    setEditingId(entry.id);
    setDraft({ occurredAt: entry.occurredAt, observation: entry.observation, location: entry.location });
    setEntryError(null);
  }

  async function saveEdit() {
    if (editingId === null) return;
    if (!isValidDateTime(draft.occurredAt)) {
      setEntryError('Enter a date and time for this entry.');
      return;
    }
    if (draft.observation.trim() === '') {
      setEntryError('Write what you observed, or cancel to keep the entry as it was.');
      return;
    }
    setSavingEntry(true);
    try {
      await updateEntry(editingId, draft);
      const updated = { id: editingId, sessionId: session.id, ...draft, observation: draft.observation.trim(), location: draft.location.trim() };
      setReady({ entries: sortEntries(entries.map((entry) => (entry.id === editingId ? updated : entry))) });
      setEditingId(null);
      setEntryError(null);
    } catch (error) {
      // The row stays open with the edits as typed.
      setEntryError(`The change was not saved. ${errorMessage(error)}`);
    } finally {
      setSavingEntry(false);
    }
  }

  const editKeys = {
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void saveEdit();
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        setEditingId(null);
        setEntryError(null);
      }
    },
  };

  const details: [string, string][] = [
    ['Subject', session.subject],
    ['Location', session.location],
    ['Investigator', session.investigator],
    ['Conditions', session.conditions],
  ];
  const minutes = sessionMinutes(session);
  const asTime = timeEntryFromSession(session);
  const range = session.startedAt
    ? `${timeOf(session.startedAt)} to ${session.endedAt ? `${timeOf(session.endedAt)}${dateOf(session.endedAt) > session.sessionDate ? ` on ${formatDate(dateOf(session.endedAt))}` : ''}` : 'still running'}`
    : session.endedAt
      ? `Ended ${timeOf(session.endedAt)}`
      : '';

  return (
    <section>
      <PageHeader
        title={`Surveillance on ${longDate(session.sessionDate)}`}
        meta={[caseTitle, range].filter(Boolean).join(' · ')}
        back={back}
        actions={
          <div className="actions">
            <Button onClick={() => void copyLog()}>Copy log as text</Button>
            {!session.endedAt && <Button onClick={() => void endSession()}>End session</Button>}
            <Button onClick={() => setEditingSession(true)} disabled={unfinishedMove !== null}>Edit session</Button>
            <Button variant="danger" onClick={askDelete}>Delete session</Button>
          </div>
        }
      />
      {unfinishedMove && (
        <Callout
          tone="warning"
          action={<Button variant="primary" onClick={() => void finishMove()} busy={finishing} busyLabel="Finishing…">Finish the move</Button>}
        >
          <p>{unfinishedMove.message}</p>
        </Callout>
      )}
      {actionError && (
        <Callout tone="warning">
          <p>{actionError}</p>
        </Callout>
      )}
      {timeAdded && billing && (
        <Callout action={<Button variant="ghost" onClick={() => setTimeAdded(false)}>Dismiss</Button>}>
          <p>
            The time was added to the case. It is on the{' '}
            <Link to={`/cases/${session.caseId}/billing`} className="link">
              Time &amp; billing tab
            </Link>
            .
          </p>
        </Callout>
      )}
      {copy?.kind === 'done' && (
        <Callout>
          <p>The log was copied. Paste it into your report or an email.</p>
        </Callout>
      )}
      {copy?.kind === 'failed' && (
        <Callout tone="warning">
          <p>The log could not be copied automatically. Select the text below and copy it yourself.</p>
          <textarea
            className="surveillance-copy-text"
            readOnly
            rows={12}
            aria-label="The log as text"
            value={copy.text}
            onFocus={(event) => event.currentTarget.select()}
          />
        </Callout>
      )}

      <Card>
        <dl className="surveillance-details">
          {details.map(([label, value]) => (
            <div key={label} className="surveillance-detail">
              <dt className="caps">{label}</dt>
              <dd>{value || <span className="muted">Not set</span>}</dd>
            </div>
          ))}
          <div className="surveillance-detail">
            <dt className="caps">Length</dt>
            <dd>
              {minutes !== null ? (
                <span className="surveillance-length">
                  {formatMinutes(minutes)}
                  {asTime && billing && (
                    <Button variant="secondary" onClick={() => void startAddingTime()}>
                      Add as time…
                    </Button>
                  )}
                </span>
              ) : (
                <span className="muted">{noLengthReason(session)}</span>
              )}
            </dd>
          </div>
        </dl>
        {session.summary.trim() !== '' && (
          <div className="surveillance-summary">
            <h2 className="caps">Summary</h2>
            <p>{session.summary}</p>
          </div>
        )}
      </Card>

      <div className="section-header">
        <h2>Log</h2>
      </div>
      {entryError && (
        <Callout tone="warning">
          <p>{entryError}</p>
        </Callout>
      )}
      {entries.length === 0 ? (
        <EmptyState title="No entries yet">
          Each entry is a time and what you saw. Type below and press Enter to add the first one.
        </EmptyState>
      ) : (
        <Table
          caption="Log entries in time order"
          rows={entries}
          rowKey={(entry) => entry.id}
          rowClassName={(entry) => (outOfRange(entry.occurredAt, session) ? 'surveillance-row surveillance-out-of-range' : 'surveillance-row')}
          columns={[
            {
              key: 'time',
              header: 'Time',
              className: 'surveillance-col-time',
              render: (entry) =>
                editingId === entry.id ? (
                  <DateTimeInput aria-label="Date and time of this entry" value={draft.occurredAt} onChange={(occurredAt) => setDraft({ ...draft, occurredAt })} {...editKeys} />
                ) : (
                  <>
                    <span className="surveillance-time">{timeOf(entry.occurredAt)}</span>
                    {dateOf(entry.occurredAt) !== session.sessionDate && (
                      <span className="surveillance-other-day">{formatDate(dateOf(entry.occurredAt))}</span>
                    )}
                  </>
                ),
            },
            {
              key: 'what',
              header: 'Observation',
              render: (entry) =>
                editingId === entry.id ? (
                  <TextInput aria-label="What you observed" value={draft.observation} maxLength={LIMITS.observation} autoFocus onChange={(observation) => setDraft({ ...draft, observation })} {...editKeys} />
                ) : (
                  <>
                    <span className="surveillance-observation">{entry.observation}</span>
                    {outOfRange(entry.occurredAt, session) === 'before' && <Badge tone="warning">Before the session started</Badge>}
                    {outOfRange(entry.occurredAt, session) === 'after' && <Badge tone="warning">After the session ended</Badge>}
                  </>
                ),
            },
            {
              key: 'where',
              header: 'Location',
              render: (entry) =>
                editingId === entry.id ? (
                  <TextInput aria-label="Location of this entry" value={draft.location} maxLength={LIMITS.location} onChange={(location) => setDraft({ ...draft, location })} {...editKeys} />
                ) : (
                  entry.location
                ),
            },
            {
              key: 'actions',
              header: <span className="visually-hidden">Actions</span>,
              className: 'surveillance-col-actions',
              render: (entry) =>
                editingId === entry.id ? (
                  <div className="actions">
                    <Button variant="primary" onClick={() => void saveEdit()} busy={savingEntry} busyLabel="Saving…">Save</Button>
                    <Button variant="ghost" onClick={() => { setEditingId(null); setEntryError(null); }}>Cancel</Button>
                  </div>
                ) : (
                  <div className="actions">
                    <Button variant="ghost" onClick={() => startEdit(entry)} aria-label={`Edit the ${timeOf(entry.occurredAt)} entry`}>Edit</Button>
                    <Button variant="ghost" onClick={() => setDeletingEntry(entry)} aria-label={`Delete the ${timeOf(entry.occurredAt)} entry`}>Delete</Button>
                  </div>
                ),
            },
          ]}
        />
      )}

      <QuickAdd
        session={session}
        entries={entries}
        onAdded={(entry) => {
          setEntryError(null);
          setReady({ entries: sortEntries([...entries, entry]) });
        }}
      />

      {documents && <SurveillanceLogDocument caseId={session.caseId} sessionId={session.id} refreshKey={loaded} />}

      {addingTime !== null && asTime && billing && (
        <TimeEntryDialog
          open
          caseId={session.caseId}
          entry={null}
          initial={asTime}
          defaultRateCents={addingTime.defaultRateCents}
          onClose={() => setAddingTime(null)}
          onSaved={() => {
            setAddingTime(null);
            setTimeAdded(true);
          }}
        />
      )}

      <SessionForm
        open={editingSession}
        onClose={() => setEditingSession(false)}
        caseId={session.caseId}
        session={session}
        entryCount={entries.length}
        onSaved={(saved) => {
          setEditingSession(false);
          if (saved.sessionDate !== session.sessionDate) void load(); // the entries moved too
          else setReady({ session: saved });
        }}
        onMoveIncomplete={(error) => {
          setEditingSession(false);
          setUnfinishedMove(error);
          void load();
        }}
      />
      <EndSessionDialog
        open={askingEnd}
        session={session}
        entries={entries}
        onClose={() => setAskingEnd(false)}
        onSaved={(endedAt) => {
          setAskingEnd(false);
          setReady({ session: { ...session, endedAt } });
        }}
      />
      <ConfirmDialog
        open={deletingEntry !== null}
        title="Delete this entry?"
        confirmLabel="Delete entry"
        destructive
        onConfirm={async () => {
          if (!deletingEntry) return;
          await deleteEntry(deletingEntry.id);
          setReady({ entries: entries.filter((entry) => entry.id !== deletingEntry.id) });
        }}
        onClose={() => setDeletingEntry(null)}
      >
        The entry at {deletingEntry ? timeOf(deletingEntry.occurredAt) : ''} is removed from the log. This cannot be undone.
      </ConfirmDialog>
      <ConfirmDialog
        open={deletingSession}
        title="Delete this session?"
        confirmLabel="Delete session"
        destructive
        onConfirm={async () => {
          await deleteSession(session.id);
          navigate(`/cases/${session.caseId}/surveillance`, { replace: true });
        }}
        onClose={() => setDeletingSession(false)}
      >
        <p>
          The session and all {entries.length} {entries.length === 1 ? 'entry' : 'entries'} in its log are removed. This
          cannot be undone. Copy the log first if you may need it.
        </p>
        <p>
          {linkedEvidence === null
            ? 'Checking for linked evidence…'
            : linkedEvidence < 0
              ? 'Any evidence items linked to this session are kept, with their files, but will no longer be linked to it.'
              : linkedEvidence === 0
                ? 'No evidence items are linked to this session.'
                : `${linkedEvidence === 1 ? '1 evidence item is' : `${linkedEvidence} evidence items are`} linked to this session. ${linkedEvidence === 1 ? 'It is' : 'They are'} kept, with ${linkedEvidence === 1 ? 'its' : 'their'} files, but will no longer be linked to it.`}
        </p>
      </ConfirmDialog>
      <p className="muted surveillance-back">
        <Link to={back.to} className="link">Back to the case</Link>
      </p>
    </section>
  );
}
