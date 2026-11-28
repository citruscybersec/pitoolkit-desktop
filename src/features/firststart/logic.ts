// Deciding whether the first-start guide shows when the records open. Pure:
// no database, no screen.
//
// The rule, in words:
//  - Asked for in preview (`?firststart=1`): show it, and remember nothing.
//  - Marked open (it appeared and was neither finished nor skipped, or
//    Settings asked for it again): show it.
//  - Finished, skipped or marked as not needed: never show it.
//  - Never decided, and the records are already in use (any case or contact,
//    or a business name saved): an install from before the guide existed.
//    Do not show it; remember it as not needed, so it never appears later.
//  - Never decided, and nothing is there: a fresh install. Show it, and
//    remember it as open until it is finished or skipped.

import { FIRST_START_OPEN } from '../../lib/settings';

/** What is stored under `FIRST_START`. */
export const GUIDE_OPEN = FIRST_START_OPEN;
export const GUIDE_FINISHED = 'finished';
export const GUIDE_SKIPPED = 'skipped';
export const GUIDE_NOT_NEEDED = 'not-needed';

export interface FirstStartFacts {
  /** The stored value, or `null` when never saved. */
  stored: string | null;
  /** Any case or contact exists. */
  hasRecords: boolean;
  businessName: string | null;
  /** Preview's `?firststart=1`. */
  forced: boolean;
}

export interface FirstStartDecision {
  show: boolean;
  /** The value to store now, or `null` to store nothing. */
  remember: string | null;
  /** Why, for the log: a fixed word. */
  reason: 'preview' | 'open' | 'done' | 'in-use' | 'new-install';
}

export function decideFirstStart({ stored, hasRecords, businessName, forced }: FirstStartFacts): FirstStartDecision {
  if (forced) return { show: true, remember: null, reason: 'preview' };
  const value = stored?.trim() ?? '';
  if (value === GUIDE_OPEN) return { show: true, remember: null, reason: 'open' };
  if (value !== '') return { show: false, remember: null, reason: 'done' };
  if (hasRecords || (businessName ?? '').trim() !== '') return { show: false, remember: GUIDE_NOT_NEEDED, reason: 'in-use' };
  return { show: true, remember: GUIDE_OPEN, reason: 'new-install' };
}
