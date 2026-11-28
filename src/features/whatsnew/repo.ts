// What "What's new" remembers: the last version whose notes were shown on
// this computer. It lives in the `settings` table under a key defined here;
// `src/lib/settings.ts` is not edited, so the key is passed through its
// functions as a setting key.

import { getDb } from '../../lib/db';
import { getSetting, setSetting, type SettingKey } from '../../lib/settings';

const LAST_SEEN_NAME: string = 'whatsnew_last_seen_version';

/** The settings key for the last version whose notes were shown. */
export const WHATS_NEW_LAST_SEEN = LAST_SEEN_NAME as SettingKey;

/** The version last seen, or null if none has been stored. */
export async function getLastSeenVersion(): Promise<string | null> {
  const value = await getSetting(WHATS_NEW_LAST_SEEN);
  return value !== null && value.trim() !== '' ? value.trim() : null;
}

export async function setLastSeenVersion(version: string): Promise<void> {
  await setSetting(WHATS_NEW_LAST_SEEN, version);
}

/** True when cases already exist, which means the app was used before this one remembered anything. */
export async function hasExistingCases(): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ found: number }>('SELECT 1 AS found FROM cases LIMIT 1');
  return rows.length > 0;
}
