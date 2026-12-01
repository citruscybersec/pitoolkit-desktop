import { beforeEach, describe, expect, it } from 'vitest';

import { getSetting, SERVICE_EXTRA_FEES, setSetting } from '../lib/settings';
import { createTestDb } from '../test/db';
import { loadSavedFees, saveSavedFees, savedFeesProblem, SUGGESTED_FEES } from './savedFees';

beforeEach(async () => {
  await createTestDb();
});

describe('saved extra fees', () => {
  it('start as never saved, so the suggestions can be offered once', async () => {
    expect(await loadSavedFees()).toBeNull();
    expect(SUGGESTED_FEES.map((fee) => fee.name)).toEqual(['Out of county', 'Rush', 'Additional address']);
    await saveSavedFees([]);
    expect(await loadSavedFees()).toEqual([]);
  });

  it('keep each name with its usual amount, or none', async () => {
    await saveSavedFees([{ name: ' Out of county ', amountCents: 2500 }, { name: 'Rush', amountCents: null }]);
    expect(await loadSavedFees()).toEqual([{ name: 'Out of county', amountCents: 2500 }, { name: 'Rush', amountCents: null }]);
    expect(await getSetting(SERVICE_EXTRA_FEES)).toBe('[{"name":"Out of county","amountCents":2500},{"name":"Rush","amountCents":null}]');
  });

  it('refuse a list that cannot be offered', async () => {
    expect(savedFeesProblem([{ name: '', amountCents: null }])).toBe('Enter a name for fee 1, or remove it.');
    expect(savedFeesProblem([{ name: 'Rush', amountCents: 0 }])).toBe('The usual amount of “Rush” must be more than zero, or left empty.');
    expect(savedFeesProblem([{ name: 'Rush', amountCents: 100 }, { name: 'rush', amountCents: null }])).toBe('“rush” is in the list twice. Remove one of them.');
    await expect(saveSavedFees([{ name: '', amountCents: null }])).rejects.toThrow('Enter a name for fee 1');
    expect(await loadSavedFees()).toBeNull();
  });

  it('read a damaged value as an empty list, and skip what makes no sense', async () => {
    await setSetting(SERVICE_EXTRA_FEES, 'not json');
    expect(await loadSavedFees()).toEqual([]);
    await setSetting(SERVICE_EXTRA_FEES, '[{"name":"Rush","amountCents":-5},{"name":""},null,{"name":"Mileage","amountCents":1.5}]');
    expect(await loadSavedFees()).toEqual([{ name: 'Rush', amountCents: null }, { name: 'Mileage', amountCents: null }]);
  });
});
