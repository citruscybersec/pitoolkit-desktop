// Tasks: queries on the `tasks` table.

import { getDb } from '../../lib/db';
import { nowLocalIso } from '../../lib/format';

export interface Task {
  id: number;
  caseId: number | null;
  title: string;
  notes: string;
  /** `YYYY-MM-DD`, or null when the task has no date. */
  dueDate: string | null;
  /** Local `YYYY-MM-DDTHH:MM` the task was ticked off; null while open. */
  doneAt: string | null;
}

export interface TaskInput {
  title: string;
  notes?: string;
  dueDate?: string | null;
}

export const MAX_TITLE_LENGTH = 200;
export const MAX_NOTES_LENGTH = 2000;

const SELECT_TASK = `SELECT id, case_id AS caseId, title, notes, due_date AS dueDate, done_at AS doneAt FROM tasks`;

function clean(input: TaskInput): { title: string; notes: string; dueDate: string | null } {
  const title = input.title.trim();
  if (title === '') throw new Error('Enter a title for the task.');
  if (title.length > MAX_TITLE_LENGTH) throw new Error(`The title is too long. Keep it under ${MAX_TITLE_LENGTH} characters.`);
  const notes = (input.notes ?? '').trim();
  if (notes.length > MAX_NOTES_LENGTH) throw new Error(`The notes are too long. Keep them under ${MAX_NOTES_LENGTH} characters.`);
  const dueDate = input.dueDate ? input.dueDate : null;
  if (dueDate !== null && !isRealDate(dueDate)) throw new Error('The due date must be a real date.');
  return { title, notes, dueDate };
}

function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/**
 * A case's tasks. Open tasks come first, soonest due date first with undated
 * ones last (then oldest first); done tasks follow, most recently done first.
 */
export async function listTasks(caseId: number): Promise<Task[]> {
  const db = await getDb();
  return db.select<Task>(
    `${SELECT_TASK} WHERE case_id = $1
     ORDER BY (done_at IS NOT NULL),
       CASE WHEN done_at IS NULL THEN (due_date IS NULL) END,
       CASE WHEN done_at IS NULL THEN due_date END,
       CASE WHEN done_at IS NULL THEN id END,
       done_at DESC, id DESC`,
    [caseId],
  );
}

export async function createTask(caseId: number, input: TaskInput): Promise<Task> {
  const { title, notes, dueDate } = clean(input);
  const db = await getDb();
  const result = await db.execute('INSERT INTO tasks (case_id, title, notes, due_date) VALUES ($1, $2, $3, $4)', [
    caseId,
    title,
    notes,
    dueDate,
  ]);
  return readTask(result.lastInsertId);
}

export async function updateTask(id: number, input: TaskInput): Promise<Task> {
  const { title, notes, dueDate } = clean(input);
  const db = await getDb();
  const result = await db.execute('UPDATE tasks SET title = $1, notes = $2, due_date = $3 WHERE id = $4', [title, notes, dueDate, id]);
  if (result.rowsAffected === 0) throw new Error('This task no longer exists.');
  return readTask(id);
}

/** Ticks a task off (done now, local time) or reopens it. */
export async function setTaskDone(id: number, done: boolean, now: Date = new Date()): Promise<Task> {
  const db = await getDb();
  const result = await db.execute('UPDATE tasks SET done_at = $1 WHERE id = $2', [done ? nowLocalIso(now) : null, id]);
  if (result.rowsAffected === 0) throw new Error('This task no longer exists.');
  return readTask(id);
}

/** Deleting a task that is already gone is not an error. */
export async function deleteTask(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM tasks WHERE id = $1', [id]);
}

/**
 * Open tasks due from `from` to `to`, both inclusive (`YYYY-MM-DD`), soonest
 * first, for the calendar and Today. A task on a closed case is left out, as
 * case due dates and update dates are; one on a case on hold still shows,
 * and a task that belongs to no case is always included. The case's own
 * Tasks tab still lists every task (`listTasks`).
 */
export async function listOpenTasksDueBetween(from: string, to: string): Promise<Task[]> {
  const db = await getDb();
  return db.select<Task>(
    `SELECT t.id, t.case_id AS caseId, t.title, t.notes, t.due_date AS dueDate, t.done_at AS doneAt
     FROM tasks t LEFT JOIN cases c ON c.id = t.case_id
     WHERE t.done_at IS NULL AND t.due_date IS NOT NULL AND t.due_date >= $1 AND t.due_date <= $2
       AND (t.case_id IS NULL OR c.status <> 'closed')
     ORDER BY t.due_date, t.id`,
    [from, to],
  );
}

async function readTask(id: number): Promise<Task> {
  const db = await getDb();
  const rows = await db.select<Task>(`${SELECT_TASK} WHERE id = $1`, [id]);
  if (rows.length === 0) throw new Error('The task was saved but could not be read back. Reopen the Tasks tab.');
  return rows[0];
}
