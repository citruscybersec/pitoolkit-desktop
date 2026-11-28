// Deciding when "What's new" appears. Pure: no database, no screen.
//
// The rule, in words:
//  - Nothing has been seen on this computer and there are no cases yet: a
//    fresh install. Show nothing; just remember this version.
//  - Nothing has been seen but cases already exist: the app was in use before
//    "What's new" existed. Show this version's notes once.
//  - The last version seen is older than this one: show the notes of every
//    version in between, newest first, once.
//  - The same version, or a newer one was seen (the app was rolled back):
//    show nothing and change nothing.
//
// A test version (0.3.0-test.1) is older than the finished 0.3.0, and shows
// the notes written for 0.3.0.

import { findEntry, type ChangelogEntry } from '../../../scripts/lib/changelog.mjs';
import { compareVersions, isValidVersion } from '../../../scripts/lib/semver.mjs';

export type WhatsNewDecision =
  /** Show these entries (newest first), then remember the current version when the person dismisses them. */
  | { action: 'show'; entries: ChangelogEntry[] }
  /** Nothing to show; store the current version as seen. */
  | { action: 'remember' }
  /** Nothing to show and nothing to store. */
  | { action: 'nothing' };

export interface DecideInput {
  entries: readonly ChangelogEntry[];
  /** The version of the app that is running. */
  current: string;
  /** The version stored as last seen, or null if none (or unreadable). */
  lastSeen: string | null;
  /** True when the computer already holds cases from earlier use. */
  hasExistingData: boolean;
}

/** The version a test version is a test of (0.3.0-test.1 gives 0.3.0). */
function baseVersion(version: string): string {
  return version.replace(/-test\.\d+$/, '');
}

export function decideWhatsNew({ entries, current, lastSeen, hasExistingData }: DecideInput): WhatsNewDecision {
  if (!isValidVersion(current)) return { action: 'nothing' };
  const seen = lastSeen !== null && isValidVersion(lastSeen) ? lastSeen : null;

  if (seen === null) {
    if (!hasExistingData) return { action: 'remember' };
    const own = findEntry([...entries], current);
    return own ? { action: 'show', entries: [own] } : { action: 'remember' };
  }

  if (compareVersions(current, seen) <= 0) return { action: 'nothing' };

  const ceiling = baseVersion(current);
  const fresh = entries.filter(
    (entry) => compareVersions(entry.version, seen) > 0 && compareVersions(entry.version, ceiling) <= 0,
  );
  return fresh.length > 0 ? { action: 'show', entries: fresh } : { action: 'remember' };
}
