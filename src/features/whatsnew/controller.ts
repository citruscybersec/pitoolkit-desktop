// Loading and dismissing "What's new". Neither function ever throws: a
// failure to read or save the last seen version must never get in the way of
// using the app.

import type { ChangelogEntry } from './changelog';
import { decideWhatsNew } from './logic';
import { getLastSeenVersion, hasExistingCases, setLastSeenVersion } from './repo';

/**
 * Works out what to show for the running `version`. Returns the entries to
 * show, or an empty list. A fresh install is quietly marked as seen.
 */
export async function loadWhatsNew(version: string, entries: readonly ChangelogEntry[]): Promise<ChangelogEntry[]> {
  try {
    const lastSeen = await getLastSeenVersion();
    // Only look for earlier use when nothing has been remembered yet.
    const hasExistingData = lastSeen === null ? await hasExistingCases() : false;
    const decision = decideWhatsNew({ entries, current: version, lastSeen, hasExistingData });
    if (decision.action === 'show') return decision.entries;
    if (decision.action === 'remember') await setLastSeenVersion(version);
    return [];
  } catch {
    return [];
  }
}

/** Remembers that `version`'s notes were seen. A failure is swallowed: the notes may show once more. */
export async function dismissWhatsNew(version: string): Promise<void> {
  try {
    await setLastSeenVersion(version);
  } catch {
    // Not being able to save this is not worth a message.
  }
}
