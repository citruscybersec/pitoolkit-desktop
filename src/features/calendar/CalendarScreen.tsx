import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { loadCalendarEvents } from '../../app/registry';
import { useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { todayIso } from '../../lib/format';
import { caseTitlesFor } from '../../shared/cases';
import type { CalendarEvent } from '../../shared/feature';
import { Button, Callout, Card, ConfirmDialog, PageHeader } from '../../ui';
import { CalendarGrid } from './CalendarGrid';
import { DayRundown, ownEventId } from './DayRundown';
import { EventDialog } from './EventDialog';
import {
  addDays,
  gridRange,
  groupByDate,
  monthGrid,
  parseIso,
  shiftIsoByMonths,
  uniqueById,
  weekDates,
  weekday,
  weekRange,
  type GridDay,
} from './grid';
import { KindIcon, kindClass, kindLabel, legendKinds } from './kinds';
import { rememberedPlace, rememberPlace, type CalendarView } from './memory';
import { deleteOwnEvent, listOwnEventPlaces, setOwnEventDone } from './repo';
import { monthText, weekText } from './text';

const FEATURE_NAMES: Record<string, string> = {
  calendar: 'calendar events and case due dates',
  updates: 'client update dates',
  tasks: 'tasks',
  service: 'service jobs',
};

export function CalendarScreen() {
  const route = useRoute();
  const queryDate = route.query.get('date');
  const queryView = route.query.get('view');
  const asked: CalendarView | null = queryView === 'month' || queryView === 'week' ? queryView : null;
  const today = todayIso();

  const [place, setPlace] = useState(() => {
    const kept = rememberedPlace();
    const selected = queryDate && parseIso(queryDate) ? queryDate : (kept?.selected ?? today);
    return { view: asked ?? kept?.view ?? ('month' as CalendarView), selected };
  });
  const { view, selected } = place;
  const selectedYmd = parseIso(selected)!;

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [caseTitles, setCaseTitles] = useState<Map<number, string>>(new Map());
  const [places, setPlaces] = useState<Map<string, string>>(new Map());
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<{ eventId: number | null; date: string } | null>(null);
  const [deleting, setDeleting] = useState<CalendarEvent | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const focusAfterMove = useRef(false);
  const selectedDayRef = useRef<HTMLButtonElement>(null);
  const requestId = useRef(0);

  useEffect(() => rememberPlace(place), [place]);

  // A link such as #/calendar?date=2026-11-27 jumps to that day; with &view=week, in the week.
  useEffect(() => {
    if (queryDate && parseIso(queryDate)) select(queryDate);
    if (asked) showView(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryDate, asked]);

  function select(date: string) {
    if (!parseIso(date)) return;
    setPlace((current) => (current.selected === date ? current : { ...current, selected: date }));
  }

  function showView(next: CalendarView) {
    setPlace((current) => (current.view === next ? current : { ...current, view: next }));
  }

  // The days on screen: the month's weeks, or the selected day's week. Cheap to work out each time.
  const weeks: GridDay[][] =
    view === 'month'
      ? monthGrid(selectedYmd.year, selectedYmd.month)
      : [weekDates(selected).map((date) => ({ date, day: parseIso(date)!.day, inMonth: true }))];

  // Only the dates of the days on screen are read.
  const { from, to } = view === 'month' ? gridRange(selectedYmd.year, selectedYmd.month) : weekRange(selected);

  useEffect(() => {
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
  }, [from, to, reload]);

  // The names of the cases the dates on screen belong to, and no others.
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

  // Where the selected day's own events take place, for its rundown.
  useEffect(() => {
    let cancelled = false;
    listOwnEventPlaces(selected)
      .then((found) => {
        if (!cancelled) setPlaces(found);
      })
      .catch((error: unknown) => console.error('Places could not be loaded for the calendar.', error));
    return () => {
      cancelled = true;
    };
  }, [selected, reload]);

  useEffect(() => {
    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    selectedDayRef.current?.focus();
  }, [selected, view]);

  const byDate = useMemo(() => groupByDate(events), [events]);
  const dayEvents = byDate.get(selected) ?? [];
  const kindsShown = useMemo(() => legendKinds(events.map((event) => event.kind)), [events]);

  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    let next: string | null = null;
    const weekdayIndex = weekday(selected);
    switch (event.key) {
      case 'ArrowLeft': next = addDays(selected, -1); break;
      case 'ArrowRight': next = addDays(selected, 1); break;
      case 'ArrowUp': next = addDays(selected, -7); break;
      case 'ArrowDown': next = addDays(selected, 7); break;
      case 'Home': next = addDays(selected, -weekdayIndex); break;
      case 'End': next = addDays(selected, 6 - weekdayIndex); break;
      case 'PageUp': next = step(-1); break;
      case 'PageDown': next = step(1); break;
      default: return;
    }
    event.preventDefault();
    focusAfterMove.current = true;
    select(next);
  }

  /** The same day a month or a week away, by the view. */
  function step(delta: number): string {
    return view === 'month' ? shiftIsoByMonths(selected, delta) : addDays(selected, 7 * delta);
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

  const title = view === 'month' ? monthText(selectedYmd.year, selectedYmd.month) : weekText(from, to);
  const unit = view === 'month' ? 'month' : 'week';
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
        <Button onClick={() => select(step(-1))} aria-label={`Previous ${unit}`}>
          ← Previous
        </Button>
        <Button onClick={() => select(today)}>Today</Button>
        <Button onClick={() => select(step(1))} aria-label={`Next ${unit}`}>
          Next →
        </Button>
        <h2 className="calendar-title" aria-live="polite">
          {title}
          {loading && <span className="muted calendar-loading"> Loading…</span>}
        </h2>
        <div className="calendar-switch" role="group" aria-label="Show the calendar by">
          <Button className="calendar-switch-button" aria-pressed={view === 'month'} onClick={() => showView('month')}>
            Month
          </Button>
          <Button className="calendar-switch-button" aria-pressed={view === 'week'} onClick={() => showView('week')}>
            Week
          </Button>
        </div>
      </div>

      <div className="calendar-layout">
        <div className="calendar-main">
          <Card padded={false} className="calendar-card">
            <CalendarGrid
              view={view}
              weeks={weeks}
              byDate={byDate}
              selected={selected}
              today={today}
              label={`${title}. Use the arrow keys to move between days.`}
              selectedRef={selectedDayRef}
              onSelect={select}
              onKeyDown={onGridKey}
            />
          </Card>
          <ul className="calendar-legend" aria-label="Colors">
            {kindsShown.map((kind) => (
              <li key={kind} className={kindClass(kind)}>
                <span className="calendar-legend-swatch">
                  <KindIcon kind={kind} />
                </span>
                {kindLabel(kind)}
              </li>
            ))}
          </ul>
        </div>

        <DayRundown
          date={selected}
          isToday={selected === today}
          events={dayEvents}
          caseTitles={caseTitles}
          places={places}
          onAdd={() => setDialog({ eventId: null, date: selected })}
          onEdit={(id) => setDialog({ eventId: id, date: selected })}
          onDelete={setDeleting}
          onDone={(event, done) => void toggleDone(event, done)}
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
