// Small rules about how a case is shown and changed. No screens, no database.

import { formatDatabaseDate, formatDate, formatDateTime, nowLocalIso, todayIso } from '../../lib/format';
import type { CaseRecord, CaseStatus } from '../../shared/cases';

/** The structured jurisdiction if any part is set, otherwise the free text from test build 0.1.0. */
export function jurisdictionText(record: CaseRecord): string {
  const parts = [record.jurisCourt, record.jurisCounty, record.jurisState].filter((part) => part !== '');
  return parts.length > 0 ? parts.join(', ') : record.jurisdiction;
}

/** True when any of the structured jurisdiction fields has a value. */
export function hasStructuredJurisdiction(record: CaseRecord): boolean {
  return [record.jurisCourt, record.jurisCounty, record.jurisState].some((part) => part !== '');
}

/**
 * What to write to `closedAt` when a case's status is saved: now when it is
 * newly closed, empty when it is reopened, and nothing (undefined) when the
 * status did not cross that line, so the original closing time is kept.
 */
export function closedAtFor(
  previous: Pick<CaseRecord, 'status' | 'closedAt'>,
  next: CaseStatus,
  now: Date = new Date(),
): string | null | undefined {
  if (next === 'closed') return previous.status === 'closed' && previous.closedAt ? undefined : nowLocalIso(now);
  return previous.status === 'closed' || previous.closedAt ? null : undefined;
}

/**
 * When the case came into the app, with the right word for it. A case is
 * "Opened" on the day it was made here. One added after it had already closed
 * (work from before PIToolkit, through "Add an existing case") was not opened
 * that day, so it reads "Added".
 */
export function openedText(record: Pick<CaseRecord, 'createdAt' | 'closedAt'>): { label: 'Opened' | 'Added'; date: string } {
  const made = new Date(`${record.createdAt.replace(' ', 'T')}Z`);
  const madeDay = Number.isNaN(made.getTime()) ? record.createdAt.slice(0, 10) : todayIso(made);
  const addedLater = record.closedAt !== null && record.closedAt.slice(0, 10) < madeDay;
  return { label: addedLater ? 'Added' : 'Opened', date: formatDatabaseDate(record.createdAt) };
}

/**
 * The closing time for a reader. A case closed here has the time it was
 * closed. One added as already closed has only a date (stored as the start
 * of that day), and showing "12:00 AM" would invent a time.
 */
export function closedText(closedAt: string): string {
  return closedAt.endsWith('T00:00') ? formatDate(closedAt.slice(0, 10)) : formatDateTime(closedAt);
}
