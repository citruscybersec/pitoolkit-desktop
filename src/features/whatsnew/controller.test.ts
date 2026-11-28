import { beforeEach, describe, expect, it } from 'vitest';

import { parseChangelog } from '../../../scripts/lib/changelog.mjs';
import { setDbForTests, type Db } from '../../lib/db';
import { getSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { dismissWhatsNew, loadWhatsNew } from './controller';
import { WHATS_NEW_LAST_SEEN, getLastSeenVersion, hasExistingCases, setLastSeenVersion } from './repo';

const entries = parseChangelog(`# T

## 0.3.0 (3 December 2026)
### New
- Three.

## 0.2.0 (26 November 2026)
### New
- Two.
`);

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});

async function addCase() {
  await db.execute("INSERT INTO cases (title, folder_path) VALUES ('A case', 'C:\\\\Cases\\\\A')");
}

describe('what is remembered', () => {
  it('starts with nothing, then keeps the last version and replaces it', async () => {
    expect(await getLastSeenVersion()).toBeNull();
    await setLastSeenVersion('0.2.0');
    expect(await getLastSeenVersion()).toBe('0.2.0');
    await setLastSeenVersion('0.3.0');
    expect(await getLastSeenVersion()).toBe('0.3.0');
    const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM settings WHERE key = $1', [WHATS_NEW_LAST_SEEN]);
    expect(rows[0].n).toBe(1);
  });

  it('is stored in the settings table under its own key', async () => {
    await setLastSeenVersion('0.2.0');
    expect(await getSetting(WHATS_NEW_LAST_SEEN)).toBe('0.2.0');
    expect(WHATS_NEW_LAST_SEEN).toBe('whatsnew_last_seen_version');
  });

  it('treats a blank stored value as nothing', async () => {
    await db.execute("INSERT INTO settings (key, value) VALUES ('whatsnew_last_seen_version', '  ')");
    expect(await getLastSeenVersion()).toBeNull();
  });

  it('knows whether cases exist', async () => {
    expect(await hasExistingCases()).toBe(false);
    await addCase();
    expect(await hasExistingCases()).toBe(true);
  });
});

describe('loadWhatsNew and dismissWhatsNew', () => {
  it('on a fresh install shows nothing, remembers the version, and stays quiet next time', async () => {
    expect(await loadWhatsNew('0.3.0', entries)).toEqual([]);
    expect(await getLastSeenVersion()).toBe('0.3.0');
    expect(await loadWhatsNew('0.3.0', entries)).toEqual([]);
  });

  it('after an update shows the notes until they are dismissed, then never again', async () => {
    await setLastSeenVersion('0.2.0');
    const first = await loadWhatsNew('0.3.0', entries);
    expect(first.map((entry) => entry.version)).toEqual(['0.3.0']);
    // Not dismissed yet (the app was closed): it shows again.
    expect((await loadWhatsNew('0.3.0', entries)).length).toBe(1);
    await dismissWhatsNew('0.3.0');
    expect(await getLastSeenVersion()).toBe('0.3.0');
    expect(await loadWhatsNew('0.3.0', entries)).toEqual([]);
  });

  it('shows the notes to someone who already has cases but has never seen a notes window', async () => {
    await addCase();
    expect((await loadWhatsNew('0.3.0', entries)).map((entry) => entry.version)).toEqual(['0.3.0']);
    expect(await getLastSeenVersion()).toBeNull();
    await dismissWhatsNew('0.3.0');
    expect(await loadWhatsNew('0.3.0', entries)).toEqual([]);
  });

  it('does not touch what is stored after going back to an older version', async () => {
    await setLastSeenVersion('0.3.0');
    expect(await loadWhatsNew('0.2.0', entries)).toEqual([]);
    expect(await getLastSeenVersion()).toBe('0.3.0');
  });

  it('never throws when the database cannot be read or written', async () => {
    const broken: Db = {
      select: () => Promise.reject(new Error('database is locked')),
      execute: () => Promise.reject(new Error('database is locked')),
    };
    setDbForTests(broken);
    await expect(loadWhatsNew('0.3.0', entries)).resolves.toEqual([]);
    await expect(dismissWhatsNew('0.3.0')).resolves.toBeUndefined();
  });

  it('never throws when only saving fails', async () => {
    await setLastSeenVersion('0.2.0');
    setDbForTests({
      select: db.select.bind(db),
      execute: () => Promise.reject(new Error('disk full')),
    });
    expect((await loadWhatsNew('0.3.0', entries)).length).toBe(1);
    await expect(dismissWhatsNew('0.3.0')).resolves.toBeUndefined();
  });
});
