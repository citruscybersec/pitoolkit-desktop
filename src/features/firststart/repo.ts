// What the first-start guide reads and remembers. The guide's own state is
// one setting (`FIRST_START`); whether the records are in use is read from
// the cases and contacts tables.

import { getDb } from '../../lib/db';
import { BUSINESS_NAME, FIRST_START, getSetting, setSetting } from '../../lib/settings';

/** True when any case or contact exists. */
export async function hasRecords(): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ found: number }>(
    'SELECT 1 AS found FROM cases UNION ALL SELECT 1 AS found FROM contacts LIMIT 1',
  );
  return rows.length > 0;
}

export function readGuideState(): Promise<string | null> {
  return getSetting(FIRST_START);
}

export function rememberGuideState(value: string): Promise<void> {
  return setSetting(FIRST_START, value);
}

export function readBusinessName(): Promise<string | null> {
  return getSetting(BUSINESS_NAME);
}
