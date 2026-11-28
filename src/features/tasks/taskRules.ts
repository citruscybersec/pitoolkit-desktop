import type { Task } from './repo';

/** An open task is overdue from the day after its due date; due today is not overdue. */
export function isOverdue(task: Pick<Task, 'dueDate' | 'doneAt'>, today: string): boolean {
  return task.doneAt === null && task.dueDate !== null && task.dueDate < today;
}
