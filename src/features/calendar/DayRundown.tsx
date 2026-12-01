// The rundown of the selected day: each date in time order with its kind,
// time, title, case and place, each opening what it belongs to.

import { Link } from '../../app/router';
import { formatTime } from '../../lib/format';
import type { CalendarEvent } from '../../shared/feature';
import { Badge, Button, Checkbox } from '../../ui';
import { KindIcon, kindClass, kindLabel } from './kinds';
import { canBeDone } from './logic';
import { longDateText } from './text';

export const ownEventId = (id: string): number | null => {
  const match = /^calendar-(\d+)$/.exec(id);
  return match ? Number(match[1]) : null;
};

export function DayRundown({
  date,
  isToday,
  events,
  caseTitles,
  places,
  onAdd,
  onEdit,
  onDelete,
  onDone,
}: {
  date: string;
  isToday: boolean;
  events: readonly CalendarEvent[];
  caseTitles: Map<number, string>;
  places: Map<string, string>;
  onAdd: () => void;
  onEdit: (id: number) => void;
  onDelete: (event: CalendarEvent) => void;
  onDone: (event: CalendarEvent, done: boolean) => void;
}) {
  const heading = longDateText(date);
  return (
    <section className="calendar-rundown" aria-labelledby="calendar-rundown-title">
      <div className="calendar-rundown-header">
        <h2 id="calendar-rundown-title">
          {heading}
          {isToday && (
            <>
              {' '}
              <Badge tone="accent">Today</Badge>
            </>
          )}
        </h2>
        <Button onClick={onAdd}>Add an event</Button>
      </div>

      {events.length === 0 ? (
        <p className="muted calendar-rundown-empty">Nothing is planned for this day. Choose Add an event to put something on it.</p>
      ) : (
        <ul className="calendar-rundown-list" aria-label={`Dates on ${heading}`}>
          {events.map((event) => {
            const ownId = ownEventId(event.id);
            const caseTitle = event.caseId !== undefined ? caseTitles.get(event.caseId) : undefined;
            const place = places.get(event.id);
            return (
              <li key={event.id} className={`calendar-rundown-item ${kindClass(event.kind)}${event.done ? ' calendar-rundown-done' : ''}`}>
                <span className="calendar-rundown-time">{event.time ? formatTime(event.time) : 'All day'}</span>
                <div className="calendar-rundown-body">
                  <span className="calendar-kind-tag">
                    <KindIcon kind={event.kind} />
                    {kindLabel(event.kind)}
                  </span>
                  <span className="calendar-rundown-title">
                    {ownId !== null ? (
                      <button type="button" className="link" onClick={() => onEdit(ownId)}>
                        {event.title}
                      </button>
                    ) : event.link ? (
                      <Link className="link" to={event.link}>
                        {event.title}
                      </Link>
                    ) : (
                      event.title
                    )}
                    {event.done && (
                      <>
                        {' '}
                        <Badge tone="success">Done</Badge>
                      </>
                    )}
                  </span>
                  {(caseTitle !== undefined || place !== undefined) && (
                    <span className="calendar-rundown-meta">
                      {caseTitle !== undefined && event.caseId !== undefined && (
                        <Link className="link" to={`/cases/${event.caseId}/overview`}>
                          {caseTitle}
                        </Link>
                      )}
                      {caseTitle !== undefined && place !== undefined && <span aria-hidden="true"> · </span>}
                      {place !== undefined && <span className="muted">{place}</span>}
                    </span>
                  )}
                </div>
                {ownId !== null && (
                  <span className="calendar-rundown-actions">
                    {canBeDone(event.kind) && (
                      <Checkbox label="Done" checked={event.done === true} onChange={(done) => onDone(event, done)} />
                    )}
                    <Button variant="ghost" onClick={() => onEdit(ownId)} aria-label={`Edit ${event.title}`}>
                      Edit
                    </Button>
                    <Button variant="ghost" onClick={() => onDelete(event)} aria-label={`Delete ${event.title}`}>
                      Delete
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
