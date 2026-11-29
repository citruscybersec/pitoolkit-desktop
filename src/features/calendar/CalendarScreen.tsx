import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { loadCalendarEvents } from '../../app/registry';
import { Link, useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatTime, todayIso } from '../../lib/format';
import { caseTitlesFor } from '../../shared/cases';
import type { CalendarEvent } from '../../shared/feature';
import { Badge, Button, Callout, Card, Checkbox, ConfirmDialog, PageHeader } from '../../ui';
import { EventDialog } from './EventDialog';
import {
  addDays,
  EVENT_KIND_LABELS,
  fitInDay,
  gridRange,
  groupByDate,
  monthGrid,
  parseIso,
  shiftIsoByMonths,
  uniqueById,
  WEEKDAY_NAMES,
} from './grid';
import { canBeDone } from './logic';
import { deleteOwnEvent, setOwnEventDone } from './repo';

const MAX_IN_DAY = 2;

const monthTitle = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

/** Formats a `YYYY-MM-DD` for display without a time zone shifting the day. */
function longDateText(iso: string): string {
  const ymd = parseIso(iso);
  return ymd ? longDate.format(new Date(ymd.year, ymd.month - 1, ymd.day)) : iso;
}

const FEATURE_NAMES: Record<string, string> = {
  calendar: 'calendar events and case due dates',
  updates: 'client update dates',
  tasks: 'tasks',
  service: 'service jobs',
};

const ownEventId = (id: string): number | null => {
  const match = /^calendar-(\d+)$/.exec(id);
  return match ? Number(match[1]) : null;
};

export function CalendarScreen() {
  const route = useRoute();
  const queryDate = route.query.get('date');
  const today = todayIso();

  const initial = queryDate && parseIso(queryDate) ? queryDate : today;
  const [selected, setSelected] = useState(initial);
  const selectedYmd = parseIso(selected)!;
  const [view, setView] = useState({ year: selectedYmd.year, month: selectedYmd.month });

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [caseTitles, setCaseTitles] = useState<Map<number, string>>(new Map());
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<{ eventId: number | null; date: string } | null>(null);
  const [deleting, setDeleting] = useState<CalendarEvent | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const focusAfterMove = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  // A link such as #/calendar?date=2026-11-27 jumps to that day.
  useEffect(() => {
    if (queryDate && parseIso(queryDate)) select(queryDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryDate]);

  function select(date: string) {
    const ymd = parseIso(date);
    if (!ymd) return;
    setSelected(date);
    setView((current) => (current.year === ymd.year && current.month === ymd.month ? current : { year: ymd.year, month: ymd.month }));
  }

  const weeks = useMemo(() => monthGrid(view.year, view.month), [view.year, view.month]);

  useEffect(() => {
    const { from, to } = gridRange(view.year, view.month);
    const mine = ++requestId.current;
    setLoading(true);
    loadCalendarEvents(from, to)
      .then((result) => {
        if (mine !== requestId.current) return;
        setEvents(uniqueById(result.events));
        setFailed(result.failed);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (mine !== requestId.current) return;
        setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (mine === requestId.current) setLoading(false);
      });
  }, [view.year, view.month, reload]);

  // The names of the cases this month's dates belong to, and no others.
  useEffect(() => {
    let cancelled = false;
    caseTitlesFor(events.flatMap((event) => (event.caseId !== undefined ? [event.caseId] : [])))
      .then((titles) => {
        if (!cancelled) setCaseTitles(titles);
      })
      .catch((error: unknown) => console.error('Case names could not be loaded for the calendar.', error));
    return () => {
      cancelled = true;
    };
  }, [events]);

  useEffect(() => {
    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${selected}"]`)?.focus();
  }, [selected, view]);

  const byDate = useMemo(() => groupByDate(events), [events]);
  const dayEvents = byDate.get(selected) ?? [];

  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    let next: string | null = null;
    const weekdayIndex = weeks.flat().findIndex((d) => d.date === selected) % 7;
    switch (event.key) {
      case 'ArrowLeft': next = addDays(selected, -1); break;
      case 'ArrowRight': next = addDays(selected, 1); break;
      case 'ArrowUp': next = addDays(selected, -7); break;
      case 'ArrowDown': next = addDays(selected, 7); break;
      case 'Home': next = addDays(selected, -weekdayIndex); break;
      case 'End': next = addDays(selected, 6 - weekdayIndex); break;
      case 'PageUp': next = shiftIsoByMonths(selected, -1); break;
      case 'PageDown': next = shiftIsoByMonths(selected, 1); break;
      default: return;
    }
    event.preventDefault();
    focusAfterMove.current = true;
    select(next);
  }

  function goMonth(delta: number) {
    select(shiftIsoByMonths(selected, delta));
  }

  async function toggleDone(event: CalendarEvent, done: boolean) {
    const id = ownEventId(event.id);
    if (id === null) return;
    try {
      await setOwnEventDone(id, done);
      setActionError(null);
    } catch (error) {
      setActionError(`The change was not saved. ${errorMessage(error)}`);
    }
    setReload((n) => n + 1);
  }

  const title = monthTitle.format(new Date(view.year, view.month - 1, 1));
  const failedText = failed.map((id) => FEATURE_NAMES[id] ?? id).join(', ');

  return (
    <section>
      <PageHeader
        title="Calendar"
        actions={
          <Button variant="primary" onClick={() => setDialog({ eventId: null, date: selected })}>
            Add event
          </Button>
        }
      />

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => setReload((n) => n + 1)}>Try again</Button>}>
          <p>The calendar could not be loaded. {loadError}</p>
        </Callout>
      )}
      {failed.length > 0 && (
        <Callout tone="warning" action={<Button onClick={() => setReload((n) => n + 1)}>Try again</Button>}>
          <p>Some dates could not be loaded and may be missing below: {failedText}.</p>
        </Callout>
      )}
      {actionError !== null && (
        <Callout tone="warning">
          <p>{actionError}</p>
        </Callout>
      )}

      <div className="calendar-toolbar">
        <Button onClick={() => goMonth(-1)} aria-label="Previous month">
          ← Previous
        </Button>
        <Button onClick={() => select(today)}>Today</Button>
        <Button onClick={() => goMonth(1)} aria-label="Next month">
          Next →
        </Button>
        <h2 className="calendar-month" aria-live="polite">
          {title}
          {loading && <span className="muted calendar-loading"> Loading…</span>}
        </h2>
      </div>

      <Card padded={false} className="calendar-card">
        <div
          ref={gridRef}
          className="calendar-grid"
          role="grid"
          aria-label={`${title}. Use the arrow keys to move between days.`}
          onKeyDown={onGridKey}
        >
          <div role="row" className="calendar-row calendar-head">
            {WEEKDAY_NAMES.map((name) => (
              <div key={name} role="columnheader" className="calendar-weekday caps">
                <abbr title={name}>{name.slice(0, 3)}</abbr>
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week[0].date} role="row" className="calendar-row">
              {week.map((day) => {
                const list = byDate.get(day.date) ?? [];
                const { shown, more } = fitInDay(list, MAX_IN_DAY);
                const isSelected = day.date === selected;
                const isToday = day.date === today;
                const label = `${longDateText(day.date)}${isToday ? ', today' : ''}. ${
                  list.length === 0 ? 'No events' : list.length === 1 ? '1 event' : `${list.length} events`
                }.`;
                return (
                  <div key={day.date} role="gridcell" aria-selected={isSelected} className="calendar-cell-wrap">
                    <button
                      type="button"
                      data-date={day.date}
                      tabIndex={isSelected ? 0 : -1}
                      aria-label={label}
                      aria-current={isToday ? 'date' : undefined}
                      className={[
                        'calendar-day',
                        day.inMonth ? '' : 'calendar-day-outside',
                        isSelected ? 'calendar-day-selected' : '',
                        isToday ? 'calendar-day-today' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => select(day.date)}
                    >
                      <span className="calendar-day-number">
                        {day.day}
                        {isToday && <span className="calendar-today-tag caps"> Today</span>}
                      </span>
                      {shown.map((event) => (
                        <span key={event.id} className={`calendar-chip${event.done ? ' calendar-chip-done' : ''}`} aria-hidden="true">
                          <strong>{EVENT_KIND_LABELS[event.kind]}</strong> {event.title}
                        </span>
                      ))}
                      {more > 0 && (
                        <span className="calendar-more" aria-hidden="true">
                          {more} more
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </Card>

      <div className="section-header calendar-agenda-header">
        <h2>{longDateText(selected)}</h2>
        <Button onClick={() => setDialog({ eventId: null, date: selected })}>Add event on this day</Button>
      </div>

      {dayEvents.length === 0 ? (
        <p className="muted">Nothing is scheduled for this day.</p>
      ) : (
        <ul className="calendar-agenda" aria-label={`Events on ${longDateText(selected)}`}>
          {dayEvents.map((event) => {
            const ownId = ownEventId(event.id);
            const caseTitle = event.caseId !== undefined ? caseTitles.get(event.caseId) : undefined;
            return (
              <li key={event.id} className={`calendar-agenda-item${event.done ? ' calendar-agenda-done' : ''}`}>
                <span className="calendar-agenda-time">{event.time ? formatTime(event.time) : 'All day'}</span>
                <Badge tone={event.kind === 'court_date' || event.kind === 'deadline' ? 'accent' : 'neutral'}>
                  {EVENT_KIND_LABELS[event.kind]}
                </Badge>
                <span className="calendar-agenda-title">
                  {event.title}
                  {event.done && <span className="muted"> (done)</span>}
                  {caseTitle !== undefined && event.caseId !== undefined && (
                    <>
                      {' '}
                      <Link className="link muted" to={`/cases/${event.caseId}/overview`}>
                        {caseTitle}
                      </Link>
                    </>
                  )}
                </span>
                <span className="calendar-agenda-actions">
                  {ownId !== null ? (
                    <>
                      {canBeDone(event.kind) && (
                        <Checkbox label="Done" checked={event.done === true} onChange={(done) => void toggleDone(event, done)} />
                      )}
                      <Button variant="ghost" onClick={() => setDialog({ eventId: ownId, date: selected })} aria-label={`Edit ${event.title}`}>
                        Edit
                      </Button>
                      <Button variant="ghost" onClick={() => setDeleting(event)} aria-label={`Delete ${event.title}`}>
                        Delete
                      </Button>
                    </>
                  ) : event.link ? (
                    <Link className="link" to={event.link} aria-label={`Open ${event.title}`}>
                      Open
                    </Link>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {dialog !== null && (
        <EventDialog
          key={`${dialog.eventId ?? 'new'}-${dialog.date}`}
          eventId={dialog.eventId}
          defaultDate={dialog.date}
          onClose={() => setDialog(null)}
          onSaved={(date) => {
            setDialog(null);
            setActionError(null);
            select(date);
            setReload((n) => n + 1);
          }}
          onGone={() => {
            setDialog(null);
            setActionError('That event no longer exists. The calendar has been refreshed.');
            setReload((n) => n + 1);
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this event?"
        confirmLabel="Delete event"
        destructive
        onConfirm={async () => {
          const id = deleting ? ownEventId(deleting.id) : null;
          if (id !== null) await deleteOwnEvent(id);
          setActionError(null);
          setReload((n) => n + 1);
        }}
        onClose={() => setDeleting(null)}
      >
        The event is removed from the calendar. The case it belongs to, if any, is not changed.
      </ConfirmDialog>
    </section>
  );
}
