import { beforeEach, describe, expect, it } from 'vitest';

import { createTestDb } from '../test/db';
import {
  BUSINESS_NAME,
  DEFAULT_HOURLY_RATE_CENTS,
  INVOICE_NEXT_NUMBER,
  SETTING_KEYS,
  getIntegerSetting,
  getSetting,
  setSetting,
} from './settings';

beforeEach(async () => {
  await createTestDb();
});

describe('settings', () => {
  it('reads null for a setting never saved', async () => {
    expect(await getSetting(BUSINESS_NAME)).toBeNull();
  });

  it('saves and replaces a value', async () => {
    await setSetting(BUSINESS_NAME, 'Northgate Investigations');
    expect(await getSetting(BUSINESS_NAME)).toBe('Northgate Investigations');
    await setSetting(BUSINESS_NAME, '');
    expect(await getSetting(BUSINESS_NAME)).toBe('');
  });

  it('keeps every key separate', async () => {
    for (const key of SETTING_KEYS) await setSetting(key, `value of ${key}`);
    for (const key of SETTING_KEYS) expect(await getSetting(key)).toBe(`value of ${key}`);
    expect(new Set(SETTING_KEYS).size).toBe(18);
  });

  it('reads whole numbers, falling back when missing or not whole', async () => {
    expect(await getIntegerSetting(INVOICE_NEXT_NUMBER, 1001)).toBe(1001);
    await setSetting(INVOICE_NEXT_NUMBER, '1042');
    expect(await getIntegerSetting(INVOICE_NEXT_NUMBER, 1001)).toBe(1042);
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '85.50');
    expect(await getIntegerSetting(DEFAULT_HOURLY_RATE_CENTS, 0)).toBe(0);
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, 'lots');
    expect(await getIntegerSetting(DEFAULT_HOURLY_RATE_CENTS, 7)).toBe(7);
  });
});
