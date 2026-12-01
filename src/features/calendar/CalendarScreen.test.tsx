// The calendar seen through the whole app: month and week, the "+N more"
// line, choosing a day and its rundown, the keys, the range each view reads,
// and the view kept while the app is open. Rendered by React's real client
// renderer into the small test DOM (src/app/testDom.ts), on a fresh database.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, TestEvent, textOf, type TestElement, type TestWindow } from '../../app/testDom';
import { setDbForTests, type Db } from '../../lib/db';
import { setSectionsOffForTests } from '../../lib/sections';
import { setSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { WHATS_NEW_LAST_SEEN } from '../whatsnew/repo';
import { KindIcon, legendKinds, kindClass, kindLabel } from './kinds';
import { forgetPlaceForTests } from './memory';
import { createOwnEvent } from './repo';
import { shortTime } from './text';

const { App } = await import('../../app/App');

let dom: ReturnType<typeof installTestDom>;
let win: TestWindow;
let container: TestElement;
let root: Root;
let db: Db;
/** Every range of dates the screen asked for, as `from to`. */
let ranges: string[];
/** A case, so the set-up guide for a new install stays away. */
let caseId: number;

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function open(hash: string) {
  win.setHash(hash);
  await act(async () => root.render(<App />));
  await settle();
}

async function go(hash: string) {
  await act(async () => win.setHash(hash));
  await settle();
}

const all = () => container.descendants();
const byClass = (name: string) => all().filter((el) => (el.getAttribute('class') ?? '').split(' ').includes(name));
const day = (date: string) => all().find((el) => el.getAttribute('data-date') === date);
const selectedDate = () => byClass('calendar-day-selected')[0]?.getAttribute('data-date');
const shownDates = () => all().flatMap((el) => (el.getAttribute('data-date') ? [el.getAttribute('data-date')!] : []));
const rundown = () => textOf(byClass('calendar-rundown')[0]);
const title = () => textOf(byClass('calendar-title')[0]);

async function click(el: TestElement | undefined) {
  if (!el) throw new Error('Nothing to click');
  await act(async () => el.click());
  await settle();
}

async function press(label: string) {
  const button = all().find((el) => el.localName === 'button' && (textOf(el) === label || el.getAttribute('aria-label') === label));
  await click(button);
}

async function key(name: string) {
  const target = day(selectedDate()!)!;
  const event = Object.assign(new TestEvent('keydown', { bubbles: true }), { key: name });
  await act(async () => {
    target.dispatchEvent(event);
  });
  await settle();
}

async function addEvent(date: string, title: string, extra: { kind?: 'event' | 'court_date' | 'deadline' | 'reminder'; time?: string; location?: string } = {}) {
  await createOwnEvent({
    caseId: null,
    title,
    kind: extra.kind ?? 'event',
    eventDate: date,
    startTime: extra.time ?? null,
    endTime: null,
    location: extra.location ?? '',
    notes: '',
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 18, 10, 0));
  dom = installTestDom();
  win = dom.win;
  Object.assign(win, { setInterval: () => 0, clearInterval: () => {} });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  setSectionsOffForTests([]);
  forgetPlaceForTests();
  db = await createTestDb();
  caseId = (await db.execute("INSERT INTO cases (title, folder_path, status) VALUES ('Harlow v. Example Logistics', 'Z:\\Harlow', 'open')", [])).lastInsertId;
  await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
  ranges = [];
  const select = db.select.bind(db);
  db.select = (async (sql: string, params?: unknown[]) => {
    if (/FROM calendar_events WHERE event_date >= \$1/.test(sql)) ranges.push(`${String(params?.[0])} ${String(params?.[1])}`);
    return select(sql, params as never);
  }) as Db['select'];
  container = win.document.createElement('div');
  win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  setDbForTests(null);
  setSectionsOffForTests([]);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the month', () => {
  it('shows what fits in a day, then "+N more", which chooses the day and lists them all', async () => {
    for (let i = 1; i <= 6; i += 1) await addEvent('2026-11-20', `Visit ${i}`, { time: `0${i}:00` });
    await addEvent('2026-11-21', 'Only one');
    await open('#/calendar');

    expect(title()).toBe('November 2026');
    const busy = day('2026-11-20')!;
    expect(textOf(busy)).toContain('Visit 1');
    expect(textOf(busy)).toContain('Visit 2');
    expect(textOf(busy)).not.toContain('Visit 3');
    expect(textOf(busy)).toContain('+4 more');
    expect(textOf(day('2026-11-21')!)).not.toContain('more');
    // Every date is in the day's name for a screen reader.
    expect(busy.getAttribute('aria-label')).toContain('6 dates');
    expect(busy.getAttribute('aria-label')).toContain('Visit 6');

    const more = byClass('calendar-more').find((el) => textOf(el) === '+4 more')!;
    await click(more.parentNode!.parentNode as TestElement);
    expect(selectedDate()).toBe('2026-11-20');
    expect(rundown()).toContain('Friday, November 20, 2026');
    for (let i = 1; i <= 6; i += 1) expect(rundown()).toContain(`Visit ${i}`);
  });

  it('reads only the days the grid shows, the neighbouring days included', async () => {
    await addEvent('2026-11-01', 'First Sunday');
    await addEvent('2026-12-05', 'Shown from the next month');
    await addEvent('2026-12-06', 'Not shown');
    await open('#/calendar');
    expect(ranges.at(-1)).toBe('2026-11-01 2026-12-05');
    expect(textOf(day('2026-12-05')!)).toContain('Shown from the next month');
    expect(shownDates()).not.toContain('2026-12-06');
    expect(textOf(container)).not.toContain('Not shown');
  });

  it('marks today and the selected day differently', async () => {
    await open('#/calendar?date=2026-11-25');
    const today = day('2026-11-18')!;
    expect(today.getAttribute('aria-current')).toBe('date');
    expect(today.getAttribute('class')).toContain('calendar-day-today');
    expect(today.getAttribute('class')).not.toContain('calendar-day-selected');
    expect(textOf(today)).toContain('Today');
    expect(day('2026-11-25')!.getAttribute('class')).toContain('calendar-day-selected');
    const cell = all().find((el) => el.getAttribute('role') === 'gridcell' && el.getAttribute('aria-selected') === 'true')!;
    expect(textOf(cell)).toContain('25');
  });
});

describe('the week', () => {
  it('shows seven days with every date, in time order with all-day first, and reads only that week', async () => {
    for (let i = 1; i <= 10; i += 1) await addEvent('2026-11-19', `Thursday ${String(i).padStart(2, '0')}`, { time: `${String(i + 8).padStart(2, '0')}:00` });
    await addEvent('2026-11-19', 'All day thing', { kind: 'deadline' });
    await addEvent('2026-11-22', 'Next week');
    await open('#/calendar?date=2026-11-19');
    await press('Week');

    expect(shownDates()).toEqual(['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
    expect(ranges.at(-1)).toBe('2026-11-15 2026-11-21');
    expect(title()).toMatch(/Nov 15\s*–\s*21, 2026/);
    const thursday = textOf(day('2026-11-19')!);
    expect(thursday).not.toContain('more');
    for (let i = 1; i <= 10; i += 1) expect(thursday).toContain(`Thursday ${String(i).padStart(2, '0')}`);
    expect(thursday.indexOf('All day thing')).toBeLessThan(thursday.indexOf('Thursday 01'));
    expect(thursday.indexOf('Thursday 09')).toBeLessThan(thursday.indexOf('Thursday 10'));
    expect(textOf(day('2026-11-16')!)).toContain('Nothing planned');
    expect(textOf(container)).not.toContain('Next week');
  });

  it('moves a week with Previous and Next, and back with Today', async () => {
    await open('#/calendar?date=2026-11-19');
    await press('Week');
    await press('Next week');
    expect(selectedDate()).toBe('2026-11-26');
    expect(shownDates()[0]).toBe('2026-11-22');
    await press('Previous week');
    await press('Previous week');
    expect(selectedDate()).toBe('2026-11-12');
    await press('Today');
    expect(selectedDate()).toBe('2026-11-18');
  });
});

describe('keys', () => {
  it('move by day, Home and End within the week, and Page Up and Page Down by month or week', async () => {
    await open('#/calendar?date=2026-11-18');
    await key('ArrowRight');
    expect(selectedDate()).toBe('2026-11-19');
    await key('ArrowDown');
    expect(selectedDate()).toBe('2026-11-26');
    await key('Home');
    expect(selectedDate()).toBe('2026-11-22');
    await key('End');
    expect(selectedDate()).toBe('2026-11-28');
    await key('PageDown');
    expect(selectedDate()).toBe('2026-12-28');
    expect(title()).toBe('December 2026');
    // The focus moves with the selected day.
    expect(win.document.activeElement?.getAttribute('data-date')).toBe('2026-12-28');

    await press('Week');
    await key('PageUp');
    expect(selectedDate()).toBe('2026-12-21');
    await key('ArrowLeft');
    expect(selectedDate()).toBe('2026-12-20');
    await key('ArrowUp');
    expect(selectedDate()).toBe('2026-12-13');
    expect(win.document.activeElement?.getAttribute('data-date')).toBe('2026-12-13');
  });
});

describe('the day', () => {
  it('lists each date with its time, kind, title, case and place, and offers Add an event', async () => {
    await createOwnEvent({
      caseId: caseId,
      title: 'Hearing on the motion',
      kind: 'court_date',
      eventDate: '2026-11-24',
      startTime: '09:30',
      endTime: null,
      location: 'Courtroom 4B',
      notes: '',
    });
    await db.execute("INSERT INTO tasks (case_id, title, due_date) VALUES ($1, 'Pull property records', '2026-11-24')", [caseId]);
    await open('#/calendar?date=2026-11-24');
    const text = rundown();
    expect(text).toContain('Tuesday, November 24, 2026');
    expect(text).toContain('Add an event');
    expect(text).toContain('Court date');
    expect(text).toContain('Hearing on the motion');
    expect(text).toContain('Courtroom 4B');
    expect(text).toContain('Harlow v. Example Logistics');
    expect(text).toContain('Task');
    expect(text.indexOf('Pull property records')).toBeLessThan(text.indexOf('Hearing on the motion'));
    const caseLink = findByText(byClass('calendar-rundown')[0], 'a', 'Harlow v. Example Logistics');
    expect(caseLink?.getAttribute('href')).toBe(`#/cases/${caseId}/overview`);
    const taskLink = findByText(byClass('calendar-rundown')[0], 'a', 'Pull property records');
    expect(taskLink?.getAttribute('href')).toContain(`/cases/${caseId}/tasks`);
  });

  it('says plainly when nothing is planned', async () => {
    await open('#/calendar?date=2026-11-23');
    expect(rundown()).toContain('Nothing is planned for this day.');
    expect(rundown()).toContain('Add an event');
  });

  it('shows a done date as done in the grid and the rundown', async () => {
    await addEvent('2026-11-24', 'Call the client', { kind: 'reminder' });
    await db.execute("UPDATE calendar_events SET done_at = '2026-11-20T09:00'", []);
    await open('#/calendar?date=2026-11-24');
    expect(byClass('calendar-entry-done')).toHaveLength(1);
    expect(day('2026-11-24')!.getAttribute('aria-label')).toContain('Call the client, done');
    expect(rundown()).toContain('Done');
  });
});

describe('a link', () => {
  it('can open a day in the week', async () => {
    await open('#/calendar?date=2026-11-19&view=week');
    expect(shownDates()).toHaveLength(7);
    expect(selectedDate()).toBe('2026-11-19');
    await go('#/calendar?date=2026-11-19&view=month');
    expect(shownDates()).toHaveLength(35);
  });
});

describe('within a session', () => {
  it('keeps the view and the day after leaving the screen and coming back', async () => {
    await open('#/calendar?date=2026-11-10');
    await press('Week');
    await key('ArrowRight');
    await go('#/cases');
    await go('#/calendar');
    expect(selectedDate()).toBe('2026-11-11');
    expect(all().find((el) => el.localName === 'button' && textOf(el) === 'Week')!.getAttribute('aria-pressed')).toBe('true');
    expect(shownDates()).toHaveLength(7);
  });
});

describe('kinds', () => {
  it('gives a kind this screen has not met a name and the grey of "other"', () => {
    expect(kindLabel('court_date')).toBe('Court date');
    expect(kindLabel('license_renewal')).toBe('License renewal');
    expect(kindLabel('')).toBe('Other');
    expect(kindClass('deadline')).toBe('calendar-kind calendar-kind-deadline');
    expect(kindClass('site_visit')).toBe('calendar-kind');
    expect(legendKinds(['task', 'site_visit', 'meeting', 'site_visit'])).toEqual([
      'court_date', 'deadline', 'task', 'reminder', 'event', 'meeting', 'training', 'license_renewal', 'update_due', 'site_visit',
    ]);
  });

  it('gives meeting, training and license renewal their own color and picture', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'calendar.css'), 'utf8');
    for (const kind of ['meeting', 'training', 'license_renewal']) {
      expect(kindClass(kind)).toBe(`calendar-kind calendar-kind-${kind}`);
      expect(css).toMatch(new RegExp(`\\.calendar-kind-${kind} \\{\\s*--calendar-kind: color-mix\\(`));
      // Its own picture, not the dot of "other".
      expect(renderToStaticMarkup(<KindIcon kind={kind} />)).toContain('<path');
    }
    expect(renderToStaticMarkup(<KindIcon kind="site_visit" />)).toContain('<circle');
  });

  it('writes a short time for a day of the month', () => {
    expect(shortTime('09:00')).toMatch(/^(9am|09:00)$/);
    expect(shortTime('20:30')).toMatch(/^(8:30pm|20:30)$/);
    expect(shortTime('soon')).toBe('soon');
  });
});
