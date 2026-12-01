// What the PI types for an event of their own, and whether it can be saved.

import { parseIso } from './grid';

// The kinds live here, not in the schema, so a new kind needs no migration.
// A stored kind this version does not know is read as `event`.
export const OWN_EVENT_KINDS = ['event', 'meeting', 'court_date', 'deadline', 'reminder', 'training', 'license_renewal'] as const;
export type OwnEventKind = (typeof OWN_EVENT_KINDS)[number];

export const OWN_EVENT_KIND_LABELS: Record<OwnEventKind, string> = {
  event: 'Event',
  meeting: 'Meeting',
  court_date: 'Court date',
  deadline: 'Deadline',
  reminder: 'Reminder',
  training: 'Training',
  license_renewal: 'License renewal',
};

/** The kinds that are something to finish: they can be ticked done, and are overdue once past and not done. */
export const DONE_KINDS: readonly OwnEventKind[] = ['reminder', 'deadline', 'license_renewal'];

/** `DONE_KINDS` as a list for SQL: fixed ids, never input. */
export const DONE_KINDS_SQL = DONE_KINDS.map((kind) => `'${kind}'`).join(', ');

/** A stored kind as this version knows it. */
export const ownEventKind = (kind: string): OwnEventKind => (OWN_EVENT_KINDS as readonly string[]).includes(kind) ? (kind as OwnEventKind) : 'event';

export const MAX_TITLE_LENGTH = 200;
export const MAX_LOCATION_LENGTH = 200;
export const MAX_NOTES_LENGTH = 5000;

/** Only these can be ticked done. */
export const canBeDone = (kind: string): boolean => (DONE_KINDS as readonly string[]).includes(kind);

export interface OwnEvent {
  id: number;
  caseId: number | null;
  title: string;
  kind: OwnEventKind;
  /** `YYYY-MM-DD`. */
  eventDate: string;
  /** `HH:MM`. */
  startTime: string | null;
  endTime: string | null;
  location: string;
  notes: string;
  /** Local `YYYY-MM-DDTHH:MM` when ticked done. */
  doneAt: string | null;
}

export interface OwnEventInput {
  caseId: number | null;
  title: string;
  kind: OwnEventKind;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string;
  notes: string;
}

export interface EventProblems {
  title?: string;
  eventDate?: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  notes?: string;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What is wrong with an event, in plain words, keyed by field. Empty when it can be saved. */
export function eventProblems(input: OwnEventInput): EventProblems {
  const problems: EventProblems = {};
  const title = input.title.trim();
  if (title === '') problems.title = 'Enter a title for the event.';
  else if (title.length > MAX_TITLE_LENGTH) problems.title = `Use ${MAX_TITLE_LENGTH} characters or fewer for the title.`;
  if (parseIso(input.eventDate) === null) problems.eventDate = 'Enter the date of the event.';
  const start = input.startTime ?? '';
  const end = input.endTime ?? '';
  if (start !== '' && !TIME.test(start)) problems.startTime = 'Enter the start time as hours and minutes, for example 9:30.';
  if (end !== '' && !TIME.test(end)) problems.endTime = 'Enter the end time as hours and minutes, for example 10:30.';
  if (end !== '' && start === '' && !problems.endTime) problems.endTime = 'Enter a start time before an end time.';
  if (start !== '' && end !== '' && !problems.startTime && !problems.endTime && end < start) {
    problems.endTime = 'The end time is before the start time. Change one of them.';
  }
  if (input.location.trim().length > MAX_LOCATION_LENGTH) {
    problems.location = `Use ${MAX_LOCATION_LENGTH} characters or fewer for the location.`;
  }
  if (input.notes.trim().length > MAX_NOTES_LENGTH) problems.notes = `Use ${MAX_NOTES_LENGTH} characters or fewer for the notes.`;
  return problems;
}

export function hasProblems(problems: EventProblems): boolean {
  return Object.keys(problems).length > 0;
}

/** `9:30` → `09:30`; anything else is returned trimmed, for `eventProblems` to judge. */
export function normaliseTime(text: string): string {
  const trimmed = text.trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : trimmed;
}
