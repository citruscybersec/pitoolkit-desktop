// The rundown for the day chosen in the month grid: its date as a heading,
// then its events in time order, each with its kind and its case. Beside the
// grid in a wide window, under it in a narrow one.

import type { Ref } from 'react';

import { Link } from '../../app/router';
import { formatTime } from '../../lib/format';
import type { CalendarEvent } from '../../shared/feature';
import { Badge, Button, Card, Checkbox } from '../../ui';
import { EVENT_KIND_LABELS } from './grid';
import { canBeDone } from './logic';

export interface DayRundownProps {
  /** The day, `YYYY-MM-DD`. */
  date: string;
  /** The day in words, e.g. "Tuesday, December 1, 2026". */
  dateText: string;
  isToday: boolean;
  /** The day's events, in time order (all-day first). */
  events: readonly CalendarEvent[];
  caseTitles: ReadonlyMap<number, string>;
  /** The calendar's own event id, or `null` for one that belongs to another feature (a task, a service job…). */
  ownId: (event: CalendarEvent) => number | null;
  onAdd: () => void;
  onEdit: (id: number) => void;
  onDelete: (event: CalendarEvent) => void;
  onToggleDone: (event: CalendarEvent, done: boolean) => void;
  /** The rundown's outer element, e.g. to bring it into view. */
  boxRef?: Ref<HTMLDivElement>;
}

/** How many events the day has, in words. */
export function rundownCount(events: readonly CalendarEvent[]): string {
  return events.length === 1 ? '1 event' : `${events.length} events`;
}

export function DayRundown(props: DayRundownProps) {
  const { date, dateText, isToday, events, caseTitles, ownId, onAdd, onEdit, onDelete, onToggleDone, boxRef } = props;
  const headingId = `calendar-rundown-${date}`;
  return (
    <div ref={boxRef} className="calendar-rundown-box">
      <Card className="calendar-rundown" role="region" aria-labelledby={headingId}>
        <div className="calendar-rundown-header">
          <div>
            <p className="caps calendar-rundown-label">{isToday ? 'Today' : 'Day rundown'}</p>
            <h2 id={headingId}>{dateText}</h2>
            {events.length > 0 && <p className="muted calendar-rundown-count">{rundownCount(events)}</p>}
          </div>
          {events.length > 0 && <Button onClick={onAdd}>Add event on this day</Button>}
        </div>

        {events.length === 0 ? (
          <div className="calendar-rundown-empty">
            <p>Nothing is scheduled for this day. Court dates, deadlines, tasks and service jobs for the day appear here.</p>
            <Button onClick={onAdd}>Add event on this day</Button>
          </div>
        ) : (
          <ol className="calendar-agenda" aria-label={`Events on ${dateText}, in time order`}>
            {events.map((event) => {
              const id = ownId(event);
              const caseTitle = event.caseId !== undefined ? caseTitles.get(event.caseId) : undefined;
              return (
                <li key={event.id} className={`calendar-agenda-item${event.done ? ' calendar-agenda-done' : ''}`}>
                  <span className="calendar-agenda-time">{event.time ? formatTime(event.time) : 'All day'}</span>
                  <span className="calendar-agenda-body">
                    <span className="calendar-agenda-what">
                      <Badge tone={event.kind === 'court_date' || event.kind === 'deadline' ? 'accent' : 'neutral'}>
                        {EVENT_KIND_LABELS[event.kind]}
                      </Badge>
                      <span className="calendar-agenda-title">
                        {event.title}
                        {event.done && <span className="muted"> (done)</span>}
                      </span>
                    </span>
                    {caseTitle !== undefined && event.caseId !== undefined && (
                      <span className="calendar-agenda-case muted">
                        Case:{' '}
                        <Link className="link" to={`/cases/${event.caseId}/overview`}>
                          {caseTitle}
                        </Link>
                      </span>
                    )}
                  </span>
                  <span className="calendar-agenda-actions">
                    {id !== null ? (
                      <>
                        {canBeDone(event.kind) && (
                          <Checkbox label="Done" checked={event.done === true} onChange={(done) => onToggleDone(event, done)} />
                        )}
                        <Button variant="ghost" onClick={() => onEdit(id)} aria-label={`Edit ${event.title}`}>
                          Edit
                        </Button>
                        <Button variant="ghost" onClick={() => onDelete(event)} aria-label={`Delete ${event.title}`}>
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
          </ol>
        )}
      </Card>
    </div>
  );
}
