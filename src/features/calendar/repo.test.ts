import { beforeEach, describe, expect, it } from 'vitest';

import { createRegistry } from '../../app/registry';
import type { Db } from '../../lib/db';
import { createTestDb } from '../../test/db';
import type { CalendarEvent } from '../../shared/feature';
import { createUpdate } from '../updates/repo';
import type { OwnEventInput } from './logic';
import {
  createOwnEvent,
  deleteOwnEvent,
  getOwnEvent,
  listCalendarEvents,
  listCaseDueDates,
  listOwnEventDates,
  listOwnEventPlaces,
  setOwnEventDone,
  updateOwnEvent,
} from './repo';

let db: Db;

async function addCase(title: string, status: string, dueDate: string | null): Promise<number> {
  const r = await db.execute('INSERT INTO cases (title, folder_path, status, due_date) VALUES ($1, $2, $3, $4)', [title, `Z:\\${title}`, status, dueDate]);
  return r.lastInsertId;
}

const input = (eventDate: string, extra: Partial<OwnEventInput> = {}): OwnEventInput => ({
  caseId: null,
  title: 'Event',
  kind: 'event',
  eventDate,
  startTime: null,
  endTime: null,
  location: '',
  notes: '',
  ...extra,
});

async function idsOf(from: string, to: string) {
  return (await listOwnEventDates(from, to)).map((e) => e.date);
}

beforeEach(async () => {
  db = await createTestDb();
});

describe('own events', () => {
  it('includes events on the first and last day of the range, and nothing outside', async () => {
    for (const d of ['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01']) await createOwnEvent(input(d));
    expect(await idsOf('2026-11-01', '2026-11-30')).toEqual(['2026-11-01', '2026-11-30']);
  });

  it('returns the date exactly as entered', async () => {
    await createOwnEvent(input('2026-11-27', { startTime: '23:30' }));
    const [event] = await listOwnEventDates('2026-11-27', '2026-11-27');
    expect(event).toMatchObject({ date: '2026-11-27', time: '23:30', kind: 'event' });
    expect(event.id).toMatch(/^calendar-\d+$/);
  });

  it('marks only reminders and deadlines as done or not done', async () => {
    await createOwnEvent(input('2026-11-27', { title: 'Plain' }));
    await createOwnEvent(input('2026-11-27', { title: 'Remind', kind: 'reminder' }));
    const events = await listOwnEventDates('2026-11-27', '2026-11-27');
    expect(events.find((e) => e.title === 'Plain')?.done).toBeUndefined();
    expect(events.find((e) => e.title === 'Remind')?.done).toBe(false);
    const remind = events.find((e) => e.title === 'Remind')!;
    await setOwnEventDone(Number(remind.id.replace('calendar-', '')), true);
    expect((await listOwnEventDates('2026-11-27', '2026-11-27')).find((e) => e.title === 'Remind')?.done).toBe(true);
    await setOwnEventDone(Number(remind.id.replace('calendar-', '')), false);
    expect((await listOwnEventDates('2026-11-27', '2026-11-27')).find((e) => e.title === 'Remind')?.done).toBe(false);
  });

  it('refuses to tick a plain event done', async () => {
    await createOwnEvent(input('2026-11-27'));
    const [event] = await listOwnEventDates('2026-11-27', '2026-11-27');
    await expect(setOwnEventDone(Number(event.id.slice(9)), true)).rejects.toThrow();
  });

  it('refuses an end time before the start time, on create and update', async () => {
    await expect(createOwnEvent(input('2026-11-27', { startTime: '10:00', endTime: '09:00' }))).rejects.toThrow(/before the start/);
    await createOwnEvent(input('2026-11-27'));
    const [event] = await listOwnEventDates('2026-11-27', '2026-11-27');
    await expect(updateOwnEvent(Number(event.id.slice(9)), input('2026-11-27', { startTime: '10:00', endTime: '09:00' }))).rejects.toThrow(/before the start/);
  });

  it('edits an event, clears the done mark when it stops being a reminder, and reports a deleted one', async () => {
    await createOwnEvent(input('2026-11-27', { kind: 'reminder' }));
    const [event] = await listOwnEventDates('2026-11-27', '2026-11-27');
    const id = Number(event.id.slice(9));
    await setOwnEventDone(id, true);
    await updateOwnEvent(id, input('2026-11-28', { kind: 'reminder', title: 'Moved', location: ' Court ' }));
    expect(await getOwnEvent(id)).toMatchObject({ eventDate: '2026-11-28', title: 'Moved', location: 'Court' });
    expect((await getOwnEvent(id))?.doneAt).not.toBeNull();
    await updateOwnEvent(id, input('2026-11-28', { kind: 'court_date' }));
    expect((await getOwnEvent(id))?.doneAt).toBeNull();
    await deleteOwnEvent(id);
    expect(await getOwnEvent(id)).toBeNull();
    await expect(updateOwnEvent(id, input('2026-11-28'))).rejects.toThrow(/no longer exists/);
  });

  it('links an event to a case, and removes it when the case is removed', async () => {
    const c = await addCase('Case', 'open', null);
    await createOwnEvent(input('2026-11-27', { caseId: c }));
    expect((await listOwnEventDates('2026-11-27', '2026-11-27'))[0].caseId).toBe(c);
    await db.execute('DELETE FROM cases WHERE id = $1', [c]);
    expect(await listOwnEventDates('2026-11-27', '2026-11-27')).toEqual([]);
  });
});

describe('case due dates', () => {
  it('gives open cases with a due date in range as deadlines, linked to the case', async () => {
    const c = await addCase('Harlow', 'open', '2026-11-30');
    await addCase('No date', 'open', null);
    await addCase('Later', 'open', '2026-12-01');
    const events = await listCaseDueDates('2026-11-01', '2026-11-30');
    expect(events).toEqual([
      { id: `case-due-${c}`, date: '2026-11-30', title: 'Case due date', kind: 'deadline', caseId: c, link: `/cases/${c}/overview` },
    ]);
  });

  it('leaves out closed cases but keeps cases on hold, whose deadlines are still real', async () => {
    await addCase('Closed', 'closed', '2026-11-10');
    const hold = await addCase('Hold', 'on_hold', '2026-11-10');
    expect((await listCaseDueDates('2026-11-01', '2026-11-30')).map((e) => e.caseId)).toEqual([hold]);
  });
});

describe('what the feature supplies and how the calendar copes with failures', () => {
  it('has unique ids across the calendar and updates features, with no double counting', async () => {
    const c = await addCase('Harlow', 'open', '2026-11-10');
    await createOwnEvent(input('2026-11-10', { caseId: c }));
    await createUpdate(c, { sentAt: '2026-11-01T09:00', contactId: null, recipient: '', method: 'email', summary: 's', nextUpdateDue: '2026-11-10' });
    const registry = createRegistry(
      [
        { id: 'calendar', calendarEvents: listCalendarEvents },
        { id: 'updates', calendarEvents: (await import('../updates/repo')).listUpdateDueEvents },
        { id: 'today' },
      ],
      { error: () => undefined },
    );
    const events = await registry.collectCalendarEvents('2026-11-01', '2026-11-30');
    expect(events).toHaveLength(3);
    expect(new Set(events.map((e) => e.id)).size).toBe(3);
    expect(events.map((e) => e.kind).sort()).toEqual(['deadline', 'event', 'update_due']);
  });

  it('still shows the other features\' dates when one source fails, and says which failed', async () => {
    await createOwnEvent(input('2026-11-10'));
    const task: CalendarEvent = { id: 'task-1', date: '2026-11-10', title: 'T', kind: 'task' };
    const registry = createRegistry(
      [
        { id: 'calendar', calendarEvents: listCalendarEvents },
        { id: 'tasks', calendarEvents: async () => [task] },
        { id: 'service', calendarEvents: async () => { throw new Error('database is locked'); } },
      ],
      { error: () => undefined },
    );
    const result = await registry.loadCalendarEvents('2026-11-01', '2026-11-30');
    expect(result.failed).toEqual(['service']);
    expect(result.events.map((e) => e.id).sort()).toEqual([expect.stringMatching(/^calendar-/), 'task-1']);
  });
});

describe('meetings, training and license renewals', () => {
  beforeEach(async () => {
    db = await createTestDb();
  });

  it('saves each new kind, and only a license renewal can be ticked done', async () => {
    await createOwnEvent(input('2026-12-02', { title: 'Meet the client', kind: 'meeting' }));
    await createOwnEvent(input('2026-12-03', { title: 'Evidence course', kind: 'training' }));
    await createOwnEvent(input('2027-03-31', { title: 'PI license renewal', kind: 'license_renewal' }));
    const events = await listOwnEventDates('2026-12-01', '2027-12-31');
    expect(events.map((event) => [event.title, event.kind, event.done])).toEqual([
      ['Meet the client', 'meeting', undefined],
      ['Evidence course', 'training', undefined],
      ['PI license renewal', 'license_renewal', false],
    ]);
    const renewal = Number(events[2].id.replace('calendar-', ''));
    await setOwnEventDone(renewal, true);
    expect((await getOwnEvent(renewal))?.doneAt).not.toBeNull();
    await expect(setOwnEventDone(Number(events[0].id.replace('calendar-', '')), true)).rejects.toThrow('cannot be ticked done');
    // Made a training session, it is no longer something to tick.
    await updateOwnEvent(renewal, input('2027-03-31', { title: 'PI license renewal', kind: 'training' }));
    expect((await getOwnEvent(renewal))?.doneAt).toBeNull();
  });

  it('shows a license renewal not done before the day asked for, as a deadline would be', async () => {
    await createOwnEvent(input('2026-03-31', { title: 'PI license renewal', kind: 'license_renewal' }));
    await createOwnEvent(input('2026-03-30', { title: 'Course', kind: 'training' }));
    const dates = await listOwnEventDates('2026-01-01', '2026-12-31', { openOnlyBefore: '2026-11-01' });
    expect(dates.map((event) => event.title)).toEqual(['PI license renewal']);
  });

  it('reads a kind this version does not know as an event', async () => {
    await db.execute("INSERT INTO calendar_events (title, kind, event_date) VALUES ('Later', 'deposition', '2026-12-05')");
    const [event] = await listOwnEventDates('2026-12-01', '2026-12-31');
    expect(event.kind).toBe('event');
    expect((await getOwnEvent(Number(event.id.replace('calendar-', ''))))?.kind).toBe('event');
  });
});

describe('the places of one day', () => {
  it('reads the place of each own event on that day only, and leaves out events with none', async () => {
    await createOwnEvent(input('2026-11-16', { title: 'Hearing', location: 'Courtroom 4, Example County Court' }));
    await createOwnEvent(input('2026-11-16', { title: 'Call the client' }));
    await createOwnEvent(input('2026-11-17', { title: 'Site visit', location: '12 Example Street' }));
    const own = await listOwnEventDates('2026-11-16', '2026-11-16');
    const places = await listOwnEventPlaces('2026-11-16');
    expect(places.size).toBe(1);
    const hearing = own.find((e) => e.title === 'Hearing')!;
    expect(places.get(hearing.id)).toBe('Courtroom 4, Example County Court');
    expect((await listOwnEventPlaces('2026-11-18')).size).toBe(0);
  });
});
