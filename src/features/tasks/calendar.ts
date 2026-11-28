import type { CalendarEvent } from '../../shared/feature';
import { listOpenTasksDueBetween } from './repo';

/** Open tasks with a due date in the range, for the calendar. */
export async function taskCalendarEvents(from: string, to: string): Promise<CalendarEvent[]> {
  const tasks = await listOpenTasksDueBetween(from, to);
  return tasks.map((task) => ({
    id: `task-${task.id}`,
    date: task.dueDate as string,
    title: task.title,
    kind: 'task',
    ...(task.caseId !== null ? { caseId: task.caseId, link: `/cases/${task.caseId}/tasks` } : {}),
    done: false,
  }));
}
