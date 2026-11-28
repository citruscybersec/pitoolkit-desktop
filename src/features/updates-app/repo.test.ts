import { beforeEach, describe, expect, it } from 'vitest';

import { CHECK_UPDATES_AT_START, getSetting, setSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { getCheckAtStart, setCheckAtStart } from './repo';

beforeEach(async () => {
  await createTestDb();
});

describe('the check-at-start setting', () => {
  it('is on until the PI turns it off', async () => {
    expect(await getCheckAtStart()).toBe(true);
  });

  it('saves off and on', async () => {
    await setCheckAtStart(false);
    expect(await getSetting(CHECK_UPDATES_AT_START)).toBe('0');
    expect(await getCheckAtStart()).toBe(false);
    await setCheckAtStart(true);
    expect(await getSetting(CHECK_UPDATES_AT_START)).toBe('1');
    expect(await getCheckAtStart()).toBe(true);
  });

  it('reads anything but "0" as on', async () => {
    await setSetting(CHECK_UPDATES_AT_START, ' 0 ');
    expect(await getCheckAtStart()).toBe(false);
    await setSetting(CHECK_UPDATES_AT_START, '');
    expect(await getCheckAtStart()).toBe(true);
  });
});
