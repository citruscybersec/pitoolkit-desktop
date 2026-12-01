// The rundown for the chosen day, drawn with React's real client renderer in
// the small test DOM.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import type { CalendarEvent } from '../../shared/feature';
import { DayRundown, rundownCount, type DayRundownProps } from './DayRundown';
import { groupByDate } from './grid';

let dom: ReturnType<typeof installTestDom>;
let container: TestElement;
let root: Root;

beforeEach(() => {
  dom = installTestDom();
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
});

const DAY = '2026-12-11';

function props(events: CalendarEvent[], extra: Partial<DayRundownProps> = {}): DayRundownProps {
  return {
    date: DAY,
    dateText: 'Friday, December 11, 2026',
    isToday: false,
    events: groupByDate(events).get(DAY) ?? [],
    caseTitles: new Map([[4, 'Harlow v. Brennan Logistics']]),
    ownId: (event) => (/^calendar-(\d+)$/.exec(event.id) ? Number(event.id.slice(9)) : null),
    onAdd: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onToggleDone: vi.fn(),
    ...extra,
  };
}

async function show(p: DayRundownProps) {
  await act(async () => root.render(<DayRundown {...p} />));
}

const items = () => container.descendants().filter((el) => el.localName === 'li');

describe('the day rundown', () => {
  it('is a region named by the date, with its events in time order, each with its kind and case', async () => {
    await show(
      props([
        { id: 'task-3', date: DAY, time: '14:30', title: 'Call the clerk', kind: 'task', caseId: 4, link: '/cases/4/tasks' },
        { id: 'calendar-7', date: DAY, time: '09:00', title: 'Hearing', kind: 'court_date', caseId: 4 },
        { id: 'calendar-8', date: DAY, title: 'Report due', kind: 'deadline' },
        { id: 'calendar-9', date: '2026-12-12', title: 'Another day', kind: 'event' },
      ]),
    );
    const region = container.descendants().find((el) => el.getAttribute('role') === 'region')!;
    const heading = container.descendants().find((el) => el.getAttribute('id') === region.getAttribute('aria-labelledby'))!;
    expect(heading.localName).toBe('h2');
    expect(textOf(heading)).toBe('Friday, December 11, 2026');
    expect(textOf(container)).toContain('Day rundown');
    expect(textOf(container)).toContain('3 events');

    const list = container.descendants().find((el) => el.localName === 'ol')!;
    expect(list.getAttribute('aria-label')).toBe('Events on Friday, December 11, 2026, in time order');
    const rows = items().map(textOf);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^All day.*Deadline.*Report due/);
    expect(rows[1]).toMatch(/Court date.*Hearing.*Case: Harlow v\. Brennan Logistics/);
    expect(rows[2]).toMatch(/Task.*Call the clerk.*Case: Harlow v\. Brennan Logistics/);
    expect(findByText(items()[1], 'a', 'Harlow v. Brennan Logistics')!.getAttribute('href')).toBe('#/cases/4/overview');
    // Another feature's item opens where it lives; the calendar's own can be edited.
    expect(findByText(items()[2], 'a', 'Open')!.getAttribute('href')).toBe('#/cases/4/tasks');
    expect(findByText(items()[1], 'button', 'Edit')).toBeDefined();
  });

  it('says "Today" above the date on today', async () => {
    await show(props([], { isToday: true }));
    expect(textOf(container).startsWith('Today')).toBe(true);
  });

  it('with nothing on the day, says what will appear and invites adding one', async () => {
    const p = props([]);
    await show(p);
    const text = textOf(container);
    expect(text).toContain(
      'Nothing is scheduled for this day. Court dates, deadlines, tasks and service jobs for the day appear here.',
    );
    expect(items()).toHaveLength(0);
    await act(async () => findByText(container, 'button', 'Add event on this day')!.click());
    expect(p.onAdd).toHaveBeenCalledTimes(1);
  });

  it('counts in words', () => {
    const one = { id: 'a', date: DAY, title: 'A', kind: 'event' } as const;
    expect(rundownCount([one])).toBe('1 event');
    expect(rundownCount([one, { ...one, id: 'b' }])).toBe('2 events');
  });
});
