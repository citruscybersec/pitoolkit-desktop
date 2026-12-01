import { describe, expect, it } from 'vitest';

import type { CalendarEvent } from '../../shared/feature';
import { addDays, daysInMonth, fitInDay, gridRange, groupByDate, monthGrid, parseIso, shiftIsoByMonths, shiftMonth, uniqueById, weekDates, weekday, weekRange } from './grid';

const ev = (id: string, date: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, date, title: id, kind: 'event', ...extra });

describe('date maths', () => {
  it('knows the weekday, starting Sunday at 0', () => {
    expect(weekday('2026-11-29')).toBe(0);
    expect(weekday('2026-11-27')).toBe(5);
    expect(weekday('2024-02-29')).toBe(4);
  });

  it('counts February in leap and non-leap years, and century years', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('shifts months across the year boundary and clamps the day', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 1, -13)).toEqual({ year: 2024, month: 12 });
    expect(shiftIsoByMonths('2026-03-31', 1)).toBe('2026-04-30');
    expect(shiftIsoByMonths('2024-01-31', 1)).toBe('2024-02-29');
  });

  it('rejects dates that do not exist', () => {
    expect(parseIso('2026-02-29')).toBeNull();
    expect(parseIso('2026-2-9')).toBeNull();
    expect(parseIso('2026-04-31')).toBeNull();
    expect(parseIso('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
  });
});

describe('monthGrid', () => {
  it('starts every week on Sunday and has seven days in each', () => {
    for (let month = 1; month <= 12; month += 1) {
      for (const week of monthGrid(2026, month)) {
        expect(week).toHaveLength(7);
        expect(weekday(week[0].date)).toBe(0);
      }
    }
  });

  it('handles a month that starts on each weekday', () => {
    // 1st of the month: Sun Feb 2026, Mon Jun 2026, Tue Sep 2026, Wed Apr 2026, Thu Oct 2026, Fri May 2026, Sat Aug 2026.
    const cases: [number, number, number][] = [[2026, 2, 0], [2026, 6, 1], [2026, 9, 2], [2026, 4, 3], [2026, 10, 4], [2026, 5, 5], [2026, 8, 6]];
    for (const [year, month, first] of cases) {
      const weeks = monthGrid(year, month);
      const firstCell = weeks.flat().findIndex((d) => d.inMonth);
      expect(firstCell).toBe(first);
      expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(daysInMonth(year, month));
    }
  });

  it('uses four weeks for a February that starts on Sunday, six when needed', () => {
    expect(monthGrid(2026, 2)).toHaveLength(4);
    expect(monthGrid(2026, 8)).toHaveLength(6);
  });

  it('shows leap day in 2024 and runs the year boundary', () => {
    const feb = monthGrid(2024, 2).flat();
    expect(feb.find((d) => d.date === '2024-02-29')?.inMonth).toBe(true);
    const dec = monthGrid(2026, 12).flat();
    expect(dec[0].date).toBe('2026-11-29');
    expect(dec[dec.length - 1].date).toBe('2027-01-02');
    expect(dec[dec.length - 1].inMonth).toBe(false);
  });

  it('reports a range whose ends are the first and last cells', () => {
    expect(gridRange(2026, 11)).toEqual({ from: '2026-11-01', to: '2026-12-05' });
    expect(gridRange(2026, 8)).toEqual({ from: '2026-07-26', to: '2026-09-05' });
  });
});

describe('grouping events for the grid', () => {
  it('groups hand-built events from several features by day, untimed first then by time', () => {
    const events: CalendarEvent[] = [
      ev('task-1', '2026-11-27', { kind: 'task', time: '14:00' }),
      ev('deadline-1', '2026-11-27', { kind: 'deadline' }),
      ev('court-1', '2026-11-27', { kind: 'court_date', time: '09:00' }),
      ev('task-2', '2026-11-01', { kind: 'task' }),
      ev('edge-last', '2026-12-05'),
    ];
    const days = groupByDate(events);
    expect(days.get('2026-11-27')?.map((e) => e.id)).toEqual(['deadline-1', 'court-1', 'task-1']);
    expect(days.get('2026-11-01')).toHaveLength(1);
    expect(days.get('2026-12-05')).toHaveLength(1);
    expect(days.get('2026-11-02')).toBeUndefined();
  });

  it('drops events with an unreadable date rather than failing', () => {
    expect(groupByDate([ev('bad', 'soon'), ev('ok', '2026-11-02')]).size).toBe(1);
  });

  it('shows what fits in a day, with the "+N more" line taking the last place', () => {
    const list = [ev('a', 'x'), ev('b', 'x'), ev('c', 'x'), ev('d', 'x')];
    expect(fitInDay(list, 3)).toMatchObject({ more: 2 });
    expect(fitInDay(list, 3).shown.map((e) => e.id)).toEqual(['a', 'b']);
    // Exactly as many as fit: all of them, and no "more" line.
    expect(fitInDay(list.slice(0, 3), 3)).toMatchObject({ more: 0 });
    expect(fitInDay(list.slice(0, 3), 3).shown).toHaveLength(3);
    expect(fitInDay(list, 1)).toMatchObject({ shown: [], more: 4 });
    expect(fitInDay([], 3)).toEqual({ shown: [], more: 0 });
  });

  it('finds the week of a day, Sunday to Saturday, across month and year ends', () => {
    expect(weekDates('2026-11-18')).toEqual(['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
    expect(weekRange('2026-11-15')).toEqual({ from: '2026-11-15', to: '2026-11-21' });
    expect(weekRange('2026-11-21')).toEqual({ from: '2026-11-15', to: '2026-11-21' });
    expect(weekRange('2027-01-01')).toEqual({ from: '2026-12-27', to: '2027-01-02' });
  });

  it('keeps one copy of a repeated id', () => {
    expect(uniqueById([ev('a', '2026-11-01'), ev('a', '2026-11-01'), ev('b', '2026-11-01')])).toHaveLength(2);
  });
});
