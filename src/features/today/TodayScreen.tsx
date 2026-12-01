import { useCallback, useEffect, useRef, useState } from 'react';

import { loadCalendarEvents } from '../../app/registry';
import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatTime, todayIso } from '../../lib/format';
import { caseTitlesFor } from '../../shared/cases';
import type { CalendarEvent } from '../../shared/feature';
import { Badge, Button, Callout, EmptyState, PageHeader, ShowMore, useShowMore } from '../../ui';
import { addDays, groupForToday, KIND_LABELS, UPCOMING_DAYS, type TodayGroups } from './groups';

const EARLIEST = '1970-01-01';

const FEATURE_NAMES: Record<string, string> = {
  calendar: 'calendar events and case due dates',
  updates: 'client update dates',
  tasks: 'tasks',
  service: 'service jobs',
};

/** Where an event's row leads: its own link, else its case, else the calendar on that day. */
function linkFor(event: CalendarEvent): string {
  if (event.link) return event.link;
  if (event.caseId !== undefined) return `/cases/${event.caseId}/overview`;
  return `/calendar?date=${event.date}`;
}

export function TodayScreen() {
  const [today, setToday] = useState(todayIso());
  const [groups, setGroups] = useState<TodayGroups | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [caseTitles, setCaseTitles] = useState<Map<number, string>>(new Map());
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const day = todayIso();
    setToday(day);
    const mine = ++requestId.current;
    try {
      // Before today only what is still to finish: past court dates and done items are not read.
      const result = await loadCalendarEvents(EARLIEST, addDays(day, UPCOMING_DAYS), { openOnlyBefore: day });
      if (mine !== requestId.current) return;
      const grouped = groupForToday(result.events, day);
      // Case names are a nicety; without them the rows still show. Only the cases on the screen are read.
      const caseIds = [...grouped.overdue, ...grouped.today, ...grouped.upcoming].flatMap((event) =>
        event.caseId !== undefined ? [event.caseId] : [],
      );
      const titles = await caseTitlesFor(caseIds).catch((error: unknown) => {
        console.error('Case names could not be loaded for Today.', error);
        return new Map<number, string>();
      });
      if (mine !== requestId.current) return;
      setCaseTitles(titles);
      setFailed(result.failed);
      setGroups(grouped);
      setLoadError(null);
    } catch (error) {
      if (mine === requestId.current) setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
    // Refresh when the PI comes back to the window, and when midnight passes.
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(() => {
      if (todayIso() !== today) void load();
    }, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [load, today]);

  const empty = groups !== null && groups.overdue.length + groups.today.length + groups.upcoming.length === 0;

  return (
    <section>
      <PageHeader title="Today" meta={formatDate(today)} actions={<Link className="link" to="/calendar">Open the calendar</Link>} />

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>Your dates could not be loaded. {loadError}</p>
        </Callout>
      )}
      {failed.length > 0 && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>
            Some dates could not be loaded and may be missing below: {failed.map((id) => FEATURE_NAMES[id] ?? id).join(', ')}.
          </p>
        </Callout>
      )}

      {groups === null && loadError === null && <p className="muted">Loading…</p>}

      {empty && (
        <EmptyState title="Nothing due this week" action={<Link className="link" to="/calendar">Open the calendar</Link>}>
          Court dates, deadlines, tasks, reminders and client updates that fall in the next {UPCOMING_DAYS} days, or are overdue,
          show here. Add a date on the calendar to see it.
        </EmptyState>
      )}

      {groups !== null && !empty && (
        <>
          <Group title="Overdue" events={groups.overdue} emptyText="Nothing is overdue." caseTitles={caseTitles} overdue />
          <Group title="Today" events={groups.today} emptyText="Nothing is dated today." caseTitles={caseTitles} />
          <Group
            title={`Next ${UPCOMING_DAYS} days`}
            events={groups.upcoming}
            emptyText="Nothing else is coming up this week."
            caseTitles={caseTitles}
          />
        </>
      )}
    </section>
  );
}

function Group({
  title,
  events,
  emptyText,
  caseTitles,
  overdue = false,
}: {
  title: string;
  events: CalendarEvent[];
  emptyText: string;
  caseTitles: Map<number, string>;
  overdue?: boolean;
}) {
  // Years of overdue dates would make a very long page: 100 at a time.
  const { limit, more } = useShowMore();
  return (
    <section className="today-group" aria-label={title}>
      <h2>
        {title} <span className="muted today-count">({events.length})</span>
      </h2>
      {events.length === 0 ? (
        <p className="muted">{emptyText}</p>
      ) : (
        <ul className="today-list">
          {events.slice(0, limit).map((event) => {
            const caseTitle = event.caseId !== undefined ? caseTitles.get(event.caseId) : undefined;
            return (
              <li key={event.id} className="today-row">
                <span className="today-when">
                  {formatDate(event.date)}
                  {event.time && <span className="muted"> {formatTime(event.time)}</span>}
                </span>
                <Badge tone={overdue ? 'danger' : 'neutral'}>{KIND_LABELS[event.kind]}</Badge>
                <span className="today-title">
                  <Link className="link" to={linkFor(event)}>
                    {event.title}
                  </Link>
                  {event.done && <span className="muted"> (done)</span>}
                  {overdue && <span className="today-overdue"> Overdue</span>}
                  {caseTitle !== undefined && <span className="muted"> · {caseTitle}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore shown={Math.min(limit, events.length)} total={events.length} noun="dates" onMore={more} />
    </section>
  );
}
