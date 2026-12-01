// A sentence for the page the PI lands on next. A create that saved the
// record but not all of its parts (a job's extra fees, a case's services, a
// contact's categories) closes its form as usual, then the record's page
// says what is missing and how to add it.
//
// Kept in memory only, for this session; never logged.

import { useEffect, useState } from 'react';

const waiting = new Map<string, string>();

/** Keys for the pages that show a notice on arrival. */
export const arrivalKey = {
  case: (id: number) => `case-${id}`,
  contact: (id: number) => `contact-${id}`,
  job: (id: number) => `job-${id}`,
};

/** Leaves `message` for the page with `key`, shown the next time it opens. */
export function leaveArrivalNotice(key: string, message: string): void {
  waiting.set(key, message);
}

/**
 * The message left for the page with `key`, if any, and a way to dismiss it.
 * Once shown it is taken, so it does not come back on a later visit.
 */
export function useArrivalNotice(key: string | null): [string | null, () => void] {
  const [shown, setShown] = useState(() => ({ key, message: key === null ? null : (waiting.get(key) ?? null) }));
  let current = shown;
  if (shown.key !== key) {
    current = { key, message: key === null ? null : (waiting.get(key) ?? null) };
    setShown(current);
  }
  useEffect(() => {
    if (key !== null) waiting.delete(key);
  }, [key]);
  return [current.message, () => setShown({ key, message: null })];
}

/** A record just created, with what to tell the PI when part of it was not saved. */
export type Created<T> = T & { warning?: string };
