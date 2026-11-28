import { beforeEach, describe, expect, it } from 'vitest';

import { createCase, updateCase } from '../../shared/cases';
import { getDb } from '../../lib/db';
import { createTestDb } from '../../test/db';
import { taskCalendarEvents } from './calendar';
import { feature } from './index';
import { createTask, deleteTask, listTasks, setTaskDone, updateTask } from './repo';
import { isOverdue } from './taskRules';

let caseId: number;
let otherCaseId: number;

beforeEach(async () => {
  await createTestDb();
  caseId = (await createCase({ title: 'A', folderPath: 'Z:\\A' })).id;
  otherCaseId = (await createCase({ title: 'B', folderPath: 'Z:\\B' })).id;
});

describe('creating and editing', () => {
  it('trims text and stores no date as null', async () => {
    const task = await createTask(caseId, { title: '  Call witness ', notes: ' ask about dates ' });
    expect(task).toMatchObject({ caseId, title: 'Call witness', notes: 'ask about dates', dueDate: null, doneAt: null });
  });

  it('rejects a blank title, an over-long title and an impossible date', async () => {
    await expect(createTask(caseId, { title: '   ' })).rejects.toThrow('Enter a title');
    await expect(createTask(caseId, { title: 'x'.repeat(201) })).rejects.toThrow('too long');
    await expect(createTask(caseId, { title: 'x', dueDate: '2026-02-30' })).rejects.toThrow('real date');
    expect(await listTasks(caseId)).toEqual([]);
  });

  it('updates a task and says so when it has been deleted meanwhile', async () => {
    const task = await createTask(caseId, { title: 'Old' });
    expect(await updateTask(task.id, { title: 'New', notes: 'n', dueDate: '2026-12-01' })).toMatchObject({
      title: 'New',
      notes: 'n',
      dueDate: '2026-12-01',
    });
    await deleteTask(task.id);
    await expect(updateTask(task.id, { title: 'Again' })).rejects.toThrow('no longer exists');
    await expect(setTaskDone(task.id, true)).rejects.toThrow('no longer exists');
    await expect(deleteTask(task.id)).resolves.toBeUndefined();
  });
});

describe('listTasks ordering', () => {
  it('puts open tasks first by due date with undated last, then done tasks most recent first', async () => {
    await createTask(caseId, { title: 'undated' });
    await createTask(caseId, { title: 'late', dueDate: '2026-12-20' });
    await createTask(caseId, { title: 'soon', dueDate: '2026-12-01' });
    await createTask(caseId, { title: 'soon too', dueDate: '2026-12-01' });
    const doneEarly = await createTask(caseId, { title: 'done early', dueDate: '2026-11-01' });
    const doneLate = await createTask(caseId, { title: 'done late' });
    await setTaskDone(doneEarly.id, true, new Date(2026, 10, 20, 9, 0));
    await setTaskDone(doneLate.id, true, new Date(2026, 10, 25, 9, 0));
    await createTask(otherCaseId, { title: 'someone else' });

    const titles = (await listTasks(caseId)).map((t) => t.title);
    expect(titles).toEqual(['soon', 'soon too', 'late', 'undated', 'done late', 'done early']);
  });
});

describe('done and undone', () => {
  it('records the local time when ticked and clears it when unticked', async () => {
    const task = await createTask(caseId, { title: 'T', dueDate: '2026-12-01' });
    const ticked = await setTaskDone(task.id, true, new Date(2026, 10, 27, 14, 5));
    expect(ticked.doneAt).toBe('2026-11-27T14:05');
    const unticked = await setTaskDone(task.id, false);
    expect(unticked.doneAt).toBeNull();
    expect(unticked.dueDate).toBe('2026-12-01');
  });
});

describe('isOverdue', () => {
  it('is overdue only from the day after the due date', () => {
    expect(isOverdue({ dueDate: '2026-11-26', doneAt: null }, '2026-11-27')).toBe(true);
    expect(isOverdue({ dueDate: '2026-11-27', doneAt: null }, '2026-11-27')).toBe(false);
    expect(isOverdue({ dueDate: '2026-11-28', doneAt: null }, '2026-11-27')).toBe(false);
  });
  it('never applies to done or undated tasks', () => {
    expect(isOverdue({ dueDate: '2026-01-01', doneAt: '2026-01-02T10:00' }, '2026-11-27')).toBe(false);
    expect(isOverdue({ dueDate: null, doneAt: null }, '2026-11-27')).toBe(false);
  });
});

describe('calendar events', () => {
  it('returns only open, dated tasks inside the range, both ends inclusive', async () => {
    await createTask(caseId, { title: 'before', dueDate: '2026-11-30' });
    const first = await createTask(caseId, { title: 'first day', dueDate: '2026-12-01' });
    const last = await createTask(otherCaseId, { title: 'last day', dueDate: '2026-12-31' });
    await createTask(caseId, { title: 'after', dueDate: '2027-01-01' });
    await createTask(caseId, { title: 'undated' });
    const finished = await createTask(caseId, { title: 'finished', dueDate: '2026-12-10' });
    await setTaskDone(finished.id, true);

    const events = await feature.calendarEvents!('2026-12-01', '2026-12-31');
    expect(events).toEqual([
      { id: `task-${first.id}`, date: '2026-12-01', title: 'first day', kind: 'task', caseId, link: `/cases/${caseId}/tasks`, done: false },
      { id: `task-${last.id}`, date: '2026-12-31', title: 'last day', kind: 'task', caseId: otherCaseId, link: `/cases/${otherCaseId}/tasks`, done: false },
    ]);
  });

  it('leaves out tasks on a closed case, keeps tasks on a case on hold and tasks with no case, and the case tab still lists them', async () => {
    const closed = await createTask(otherCaseId, { title: 'Send report', dueDate: '2026-11-20' });
    const held = (await createCase({ title: 'Held', folderPath: 'Z:\\H' })).id;
    const onHold = await createTask(held, { title: 'On hold', dueDate: '2026-11-21' });
    const open = await createTask(caseId, { title: 'Open case', dueDate: '2026-11-22' });
    const db = await getDb();
    const loose = await db.execute("INSERT INTO tasks (case_id, title, due_date) VALUES (NULL, 'No case', '2026-11-23')");
    await updateCase(otherCaseId, { status: 'closed', closedAt: '2026-11-21T10:00' });
    await updateCase(held, { status: 'on_hold' });

    const events = await taskCalendarEvents('1970-01-01', '2026-12-31');
    expect(events.map((e) => e.id)).toEqual([`task-${onHold.id}`, `task-${open.id}`, `task-${loose.lastInsertId}`]);
    expect(events[2]).toEqual({ id: `task-${loose.lastInsertId}`, date: '2026-11-23', title: 'No case', kind: 'task', done: false });
    expect((await listTasks(otherCaseId)).map((t) => t.id)).toEqual([closed.id]);
  });

  it('returns nothing for an empty range and does not list case due dates', async () => {
    await createCase({ title: 'With due date', folderPath: 'Z:\\C', dueDate: '2026-12-05' });
    expect(await taskCalendarEvents('2026-12-01', '2026-12-31')).toEqual([]);
  });
});

describe('the tasks feature', () => {
  it('adds a Tasks tab at order 30', () => {
    expect(feature.caseTabs?.map((tab) => [tab.id, tab.order])).toEqual([['tasks', 30]]);
  });
});
