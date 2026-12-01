// The month grid and the week, drawn the same way: a grid of day buttons
// with one focusable day at a time (the selected one) and the arrow keys to
// move. Each day shows its dates as short colored entries.

import type { KeyboardEvent, Ref } from 'react';

import { formatTime } from '../../lib/format';
import type { CalendarEvent } from '../../shared/feature';
import { fitInDay, WEEKDAY_NAMES, type GridDay } from './grid';
import { KindIcon, kindClass, kindLabel } from './kinds';
import { longDateText, shortTime } from './text';

/** Lines of dates a day of the month has room for; with more, the last line says "+N more". */
export const MONTH_LINES = 3;

/** What a screen reader hears for one date: "9:30 AM, Court date: Hearing, done". */
export function spokenEvent(event: CalendarEvent): string {
  return `${event.time ? `${formatTime(event.time)}, ` : ''}${kindLabel(event.kind)}: ${event.title}${event.done ? ', done' : ''}`;
}

function dayLabel(date: string, isToday: boolean, list: readonly CalendarEvent[]): string {
  const head = `${longDateText(date)}${isToday ? ', today' : ''}.`;
  if (list.length === 0) return `${head} Nothing planned.`;
  const count = list.length === 1 ? '1 date' : `${list.length} dates`;
  return `${head} ${count}: ${list.map(spokenEvent).join('; ')}.`;
}

function Entry({ event, week }: { event: CalendarEvent; week: boolean }) {
  const time = event.time ? (week ? formatTime(event.time) : shortTime(event.time)) : week ? 'All day' : '';
  return (
    <span className={`calendar-entry ${kindClass(event.kind)}${event.done ? ' calendar-entry-done' : ''}`} title={`${kindLabel(event.kind)}: ${event.title}`}>
      <KindIcon kind={event.kind} />
      {time !== '' && <span className="calendar-entry-time">{time}</span>}
      <span className="calendar-entry-title">{event.title}</span>
    </span>
  );
}

export function CalendarGrid({
  view,
  weeks,
  byDate,
  selected,
  today,
  label,
  selectedRef,
  onSelect,
  onKeyDown,
}: {
  view: 'month' | 'week';
  weeks: GridDay[][];
  byDate: Map<string, CalendarEvent[]>;
  selected: string;
  today: string;
  label: string;
  /** Set to the selected day's button, so keys can move the focus with the selection. */
  selectedRef: Ref<HTMLButtonElement>;
  onSelect: (date: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const week = view === 'week';
  return (
    <div className={`calendar-grid calendar-grid-${view}`} role="grid" aria-label={label} onKeyDown={onKeyDown}>
      <div role="row" className="calendar-row calendar-head">
        {WEEKDAY_NAMES.map((name) => (
          <div key={name} role="columnheader" className="calendar-weekday caps">
            <abbr title={name}>{name.slice(0, 3)}</abbr>
          </div>
        ))}
      </div>
      {weeks.map((days) => (
        <div key={days[0].date} role="row" className="calendar-row">
          {days.map((day) => {
            const list = byDate.get(day.date) ?? [];
            const { shown, more } = week ? { shown: list, more: 0 } : fitInDay(list, MONTH_LINES);
            const isSelected = day.date === selected;
            const isToday = day.date === today;
            return (
              <div key={day.date} role="gridcell" aria-selected={isSelected} className="calendar-cell-wrap">
                <button
                  type="button"
                  ref={isSelected ? selectedRef : undefined}
                  data-date={day.date}
                  tabIndex={isSelected ? 0 : -1}
                  aria-label={dayLabel(day.date, isToday, list)}
                  aria-current={isToday ? 'date' : undefined}
                  className={[
                    'calendar-day',
                    day.inMonth ? '' : 'calendar-day-outside',
                    isSelected ? 'calendar-day-selected' : '',
                    isToday ? 'calendar-day-today' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => onSelect(day.date)}
                >
                  <span className="calendar-day-head" aria-hidden="true">
                    <span className="calendar-day-number">{day.day}</span>
                    {isToday && <span className="calendar-today-tag">Today</span>}
                  </span>
                  <span className="calendar-entries" aria-hidden="true">
                    {shown.map((event) => (
                      <Entry key={event.id} event={event} week={week} />
                    ))}
                    {more > 0 && <span className="calendar-more">+{more} more</span>}
                    {week && list.length === 0 && <span className="calendar-week-empty">Nothing planned</span>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
