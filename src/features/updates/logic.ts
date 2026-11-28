// Rules for client updates that need no database: which update counts as the
// latest, and whether a typed update can be saved.

export const UPDATE_METHODS = ['email', 'phone', 'in_person', 'text', 'letter', 'other'] as const;
export type UpdateMethod = (typeof UPDATE_METHODS)[number];

export const UPDATE_METHOD_LABELS: Record<UpdateMethod, string> = {
  email: 'Email',
  phone: 'Phone',
  in_person: 'In person',
  text: 'Text',
  letter: 'Letter',
  other: 'Other',
};

export const MAX_SUMMARY_LENGTH = 5000;
export const MAX_RECIPIENT_LENGTH = 200;

export interface ClientUpdate {
  id: number;
  caseId: number;
  /** Local `YYYY-MM-DDTHH:MM`. */
  sentAt: string;
  contactId: number | null;
  recipient: string;
  method: UpdateMethod;
  summary: string;
  /** `YYYY-MM-DD`, when the next update was promised. */
  nextUpdateDue: string | null;
}

export interface UpdateInput {
  sentAt: string;
  contactId: number | null;
  recipient: string;
  method: UpdateMethod;
  summary: string;
  nextUpdateDue: string | null;
}

/** Newest first: by when it was sent, then by the order it was entered. */
export function compareUpdatesNewestFirst(a: ClientUpdate, b: ClientUpdate): number {
  if (a.sentAt !== b.sentAt) return a.sentAt < b.sentAt ? 1 : -1;
  return b.id - a.id;
}

/** The most recent update, or null. It alone decides the case's next due date. */
export function latestUpdate(updates: readonly ClientUpdate[]): ClientUpdate | null {
  let latest: ClientUpdate | null = null;
  for (const update of updates) {
    if (latest === null || compareUpdatesNewestFirst(update, latest) < 0) latest = update;
  }
  return latest;
}

/** The date the next update is due: the latest update's promise. An older update's promise is superseded. */
export function nextUpdateDue(updates: readonly ClientUpdate[]): string | null {
  return latestUpdate(updates)?.nextUpdateDue ?? null;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d$/;

/** True for a real calendar date written `YYYY-MM-DD` (rejects 2026-02-30). */
export function isRealDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

export function isRealDateTime(value: string): boolean {
  return DATE_TIME.test(value) && isRealDate(value.slice(0, 10));
}

export interface UpdateProblems {
  sentAt?: string;
  recipient?: string;
  summary?: string;
  nextUpdateDue?: string;
}

/**
 * What is wrong with an update, in plain words, keyed by field. Empty when it
 * can be saved. The form passes `today` (`YYYY-MM-DD`), and then an update
 * dated after today is refused: the log records what has happened, and a
 * future one would count as the latest and hide the real next-update date.
 */
export function updateProblems(input: UpdateInput, today?: string): UpdateProblems {
  const problems: UpdateProblems = {};
  if (!isRealDateTime(input.sentAt)) problems.sentAt = 'Enter the date and time the client was updated.';
  else if (today !== undefined && input.sentAt.slice(0, 10) > today) {
    problems.sentAt = 'This date is after today. Log an update once the client has been told.';
  }
  if (input.recipient.trim().length > MAX_RECIPIENT_LENGTH) {
    problems.recipient = `Use ${MAX_RECIPIENT_LENGTH} characters or fewer for the recipient.`;
  }
  const summary = input.summary.trim();
  if (summary === '') problems.summary = 'Write a short summary of what the client was told.';
  else if (summary.length > MAX_SUMMARY_LENGTH) {
    problems.summary = `Use ${MAX_SUMMARY_LENGTH} characters or fewer. This one is ${summary.length}.`;
  }
  if (input.nextUpdateDue !== null && input.nextUpdateDue !== '') {
    if (!isRealDate(input.nextUpdateDue)) problems.nextUpdateDue = 'Enter a real date for the next update.';
    else if (!problems.sentAt && input.nextUpdateDue < input.sentAt.slice(0, 10)) {
      problems.nextUpdateDue = 'The next update cannot be due before this one was sent.';
    }
  }
  return problems;
}

export function hasProblems(problems: UpdateProblems): boolean {
  return Object.keys(problems).length > 0;
}
