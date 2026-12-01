import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { loadCalendarEvents } from '../../app/registry';
import { useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { todayIso } from '../../lib/format';
import { listCases } from '../../shared/cases';
import type { CalendarEvent } from '../../shared/feature';
import { Button, Callout, Card, ConfirmDialog, PageHeader } from '../../ui';
import { DayRundown } from './DayRundown';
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
import { deleteOwnEvent, setOwnEventDone } from './repo';

const MAX_IN_DAY = 2;

/** When the day's rundown is under the grid rather than beside it; matches `.calendar-layout` in calendar.css. */
const RUNDOWN_UNDER_GRID = '(max-width: 1199px)';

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
  const rundownRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    let cancelled = false;
    listCases()
      .then((cases) => {
        if (!cancelled) setCaseTitles(new Map(cases.map((c) => [c.id, c.title])));
      })
      .catch((error: unknown) => console.error('Case names could not be loaded for the calendar.', error));
    return () => {
      cancelled = true;
    };
  }, [reload]);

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

  /**
   * After a day is clicked, brings its rundown into view when it is under the
   * grid (a narrow window) rather than beside it. Moving by keyboard does not
   * scroll, so the grid stays where it is.
   */
  function showRundown() {
    const box = rundownRef.current;
    if (!box || typeof window.matchMedia !== 'function' || !window.matchMedia(RUNDOWN_UNDER_GRID).matches) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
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

      {/* The day's rundown is beside the grid in a wide window and under it in a narrow one. */}
      <div className="calendar-layout">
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
                        onClick={() => {
                          select(day.date);
                          showRundown();
                        }}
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


        <DayRundown
          date={selected}
          dateText={longDateText(selected)}
          isToday={selected === today}
          events={dayEvents}
          caseTitles={caseTitles}
          ownId={(event) => ownEventId(event.id)}
          onAdd={() => setDialog({ eventId: null, date: selected })}
          onEdit={(id) => setDialog({ eventId: id, date: selected })}
          onDelete={setDeleting}
          onToggleDone={(event, done) => void toggleDone(event, done)}
          boxRef={rundownRef}
        />
      </div>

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
