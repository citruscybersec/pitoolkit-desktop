import { describe, expect, it } from 'vitest';

import type { CalendarEvent } from '../../shared/feature';
import { addDays, groupForToday } from './groups';

const ev = (id: string, date: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, date, title: id, kind: 'task', ...extra });
const ids = (list: CalendarEvent[]) => list.map((e) => e.id);
const TODAY = '2026-11-27';

describe('groupForToday', () => {
  it('splits at the day boundary: yesterday is overdue, today is today, tomorrow is upcoming', () => {
    const g = groupForToday([ev('y', '2026-11-26'), ev('t', TODAY), ev('n', '2026-11-28')], TODAY);
    expect(ids(g.overdue)).toEqual(['y']);
    expect(ids(g.today)).toEqual(['t']);
    expect(ids(g.upcoming)).toEqual(['n']);
  });

  it('includes the seventh day ahead and leaves out the eighth', () => {
    const g = groupForToday([ev('d7', '2026-12-04'), ev('d8', '2026-12-05')], TODAY);
    expect(ids(g.upcoming)).toEqual(['d7']);
  });

  it('counts the week across a month and year end', () => {
    const g = groupForToday([ev('a', '2027-01-03'), ev('b', '2027-01-04')], '2026-12-27');
    expect(ids(g.upcoming)).toEqual(['a']);
    expect(addDays('2026-12-31', 7)).toBe('2027-01-07');
  });

  it('never calls a done item overdue, but still lists a done item dated today', () => {
    const g = groupForToday([ev('old-done', '2026-11-01', { done: true }), ev('old', '2026-11-01'), ev('today-done', TODAY, { done: true })], TODAY);
    expect(ids(g.overdue)).toEqual(['old']);
    expect(ids(g.today)).toEqual(['today-done']);
  });

  it('treats a deadline, a task and an update due alike, and orders by date then time', () => {
    const g = groupForToday(
      [
        ev('late', TODAY, { time: '15:00', kind: 'court_date' }),
        ev('untimed', TODAY, { kind: 'deadline' }),
        ev('early', TODAY, { time: '08:00', kind: 'update_due' }),
        ev('older', '2026-11-01'),
        ev('old', '2026-10-01'),
      ],
      TODAY,
    );
    expect(ids(g.today)).toEqual(['untimed', 'early', 'late']);
    expect(ids(g.overdue)).toEqual(['old', 'older']);
  });

  it('never calls a past court date or event overdue, however old', () => {
    const g = groupForToday(
      [
        ev('hearing', '2026-10-01', { kind: 'court_date', time: '09:00' }),
        ev('lunch', '2026-11-02', { kind: 'event' }),
        ev('task', '2026-11-02', { kind: 'task', done: false }),
        ev('deadline', '2026-11-03', { kind: 'deadline' }),
        ev('reminder', '2026-11-04', { kind: 'reminder', done: false }),
        ev('update', '2026-11-05', { kind: 'update_due' }),
      ],
      TODAY,
    );
    expect(ids(g.overdue)).toEqual(['task', 'deadline', 'reminder', 'update']);
    expect([...g.today, ...g.upcoming]).toEqual([]);
  });

  it('still lists a court date and an event on their day and in the week ahead', () => {
    const g = groupForToday([ev('hearing', TODAY, { kind: 'court_date' }), ev('meeting', '2026-11-30', { kind: 'event' })], TODAY);
    expect(ids(g.today)).toEqual(['hearing']);
    expect(ids(g.upcoming)).toEqual(['meeting']);
  });

  it('is empty for no events, and skips repeated ids and unreadable dates', () => {
    expect(groupForToday([], TODAY)).toEqual({ overdue: [], today: [], upcoming: [] });
    const g = groupForToday([ev('a', TODAY), ev('a', TODAY), ev('bad', 'soon')], TODAY);
    expect(ids(g.today)).toEqual(['a']);
  });
});
