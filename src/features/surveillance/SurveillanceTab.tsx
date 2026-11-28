import { useCallback, useEffect, useState } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatMinutes } from '../../lib/format';
import type { CaseRecord } from '../../shared/cases';
import { Button, Callout, EmptyState, Table } from '../../ui';
import { SessionForm } from './SessionForm';
import { dateOf, longDate, noLengthReason, sessionMinutes, timeOf, totalSessionMinutes } from './logic';
import { listSessions, type SessionListItem } from './repo';

/** The case's surveillance sessions, newest first. */
export function SurveillanceTab({ record }: { record: CaseRecord }) {
  const [sessions, setSessions] = useState<SessionListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setSessions(await listSessions(record.id));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [record.id]);

  useEffect(() => {
    setSessions(null);
    void load();
  }, [load]);

  const newButton = (
    <Button variant="primary" onClick={() => setCreating(true)}>
      New session
    </Button>
  );

  return (
    <>
      <div className="section-header">
        <h2>Surveillance sessions</h2>
        {sessions && sessions.length > 0 && newButton}
      </div>
      {loadError && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The surveillance sessions could not be loaded. {loadError}</p>
        </Callout>
      )}
      {!loadError && sessions === null && <p className="muted">Loading sessions…</p>}
      {sessions && sessions.length === 0 && (
        <EmptyState title="No surveillance sessions yet" action={newButton}>
          A session is one stretch of watching, with a log of what you saw and when. Start one to begin writing the log.
        </EmptyState>
      )}
      {sessions && sessions.length > 0 && <SessionsTotal sessions={sessions} />}
      {sessions && sessions.length > 0 && (
        <Table
          caption="Surveillance sessions"
          rows={sessions}
          rowKey={(session) => session.id}
          columns={[
            {
              key: 'date',
              className: 'col-fit',
              header: 'Date',
              render: (session) => (
                <Link to={`/surveillance/${session.id}`} className="link">
                  {longDate(session.sessionDate)}
                </Link>
              ),
            },
            {
              key: 'times',
              className: 'col-fit',
              header: 'Time',
              render: (session) => {
                if (!session.startedAt && !session.endedAt) return <span className="muted">Not set</span>;
                const start = session.startedAt ? timeOf(session.startedAt) : '?';
                if (!session.endedAt) return `${start} to still running`;
                const nextDay = dateOf(session.endedAt) > session.sessionDate ? ' (next day)' : '';
                return `${start} to ${timeOf(session.endedAt)}${nextDay}`;
              },
            },
            {
              key: 'length',
              className: 'col-fit',
              header: 'Length',
              render: (session) => {
                const minutes = sessionMinutes(session);
                return minutes !== null ? (
                  <span className="surveillance-nowrap">{formatMinutes(minutes)}</span>
                ) : (
                  <span className="muted">{noLengthReason(session)}</span>
                );
              },
            },
            { key: 'subject', header: 'Subject', render: (session) => session.subject || <span className="muted">Not set</span> },
            { key: 'location', header: 'Location', render: (session) => session.location || <span className="muted">Not set</span> },
            { key: 'entries', header: 'Entries', numeric: true, render: (session) => session.entryCount },
          ]}
        />
      )}
      <SessionForm
        open={creating}
        onClose={() => setCreating(false)}
        caseId={record.id}
        onSaved={(session) => {
          setCreating(false);
          navigate(`/surveillance/${session.id}`);
        }}
      />
    </>
  );
}

/** The total time watched on the case, and which sessions it leaves out because they have no length. */
function SessionsTotal({ sessions }: { sessions: readonly SessionListItem[] }) {
  const total = totalSessionMinutes(sessions);
  const left =
    total.uncounted === 0
      ? ''
      : total.uncounted === 1
        ? ' One session is not counted: it does not have both a start and an end time, so it has no length.'
        : ` ${total.uncounted} sessions are not counted: they do not have both a start and an end time, so they have no length.`;
  return (
    <p className="surveillance-total">
      {total.counted === 0 ? (
        <>
          <strong>Total time: none yet.</strong>
          {total.uncounted === 1
            ? ' The session does not have both a start and an end time, so it has no length.'
            : ' None of the sessions has both a start and an end time, so none has a length.'}
        </>
      ) : (
        <>
          <strong>Total time: {formatMinutes(total.minutes)}</strong>
          {total.counted === 1 ? ' in 1 session.' : ` in ${total.counted} sessions.`}
          {left}
        </>
      )}
    </p>
  );
}
