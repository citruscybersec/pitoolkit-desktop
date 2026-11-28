import { describe, expect, it } from 'vitest';

import { sumCents, timeAmountCents } from './amounts';

describe('timeAmountCents', () => {
  it('works out whole hours and parts of hours exactly', () => {
    expect(timeAmountCents(60, 8500)).toBe(8500);
    expect(timeAmountCents(90, 8500)).toBe(12750);
    expect(timeAmountCents(195, 8500)).toBe(27625);
  });

  it('rounds a half cent up', () => {
    // 1 minute at $1.50 an hour is 2.5 cents.
    expect(timeAmountCents(1, 150)).toBe(3);
    // 1 minute at $0.90 an hour is 1.5 cents.
    expect(timeAmountCents(1, 90)).toBe(2);
    // 7 minutes at $1.50 an hour is 17.5 cents.
    expect(timeAmountCents(7, 150)).toBe(18);
  });

  it('rounds just under a half cent down and just over it up', () => {
    // 29 / 60 of a cent and 31 / 60 of a cent.
    expect(timeAmountCents(1, 29)).toBe(0);
    expect(timeAmountCents(1, 31)).toBe(1);
    // 20 minutes at $85.01 is 2833.666… cents; at $85.00, 2833.333… cents.
    expect(timeAmountCents(20, 8501)).toBe(2834);
    expect(timeAmountCents(20, 8500)).toBe(2833);
  });

  it('gives the same answer as the exact fraction for every minute of a day at awkward rates', () => {
    for (const rate of [1, 7, 99, 8333, 12_345, 1_000_000]) {
      for (let minutes = 1; minutes <= 1440; minutes += 1) {
        const product = BigInt(minutes) * BigInt(rate);
        const expected = Number((product * 2n + 60n) / 120n);
        expect(timeAmountCents(minutes, rate)).toBe(expected);
      }
    }
  });

  it('charges nothing at a rate of zero', () => {
    expect(timeAmountCents(480, 0)).toBe(0);
  });

  it('refuses fractions and negative values', () => {
    expect(() => timeAmountCents(1.5, 100)).toThrow();
    expect(() => timeAmountCents(60, 85.5)).toThrow();
    expect(() => timeAmountCents(-1, 100)).toThrow();
    expect(() => timeAmountCents(60, -100)).toThrow();
  });
});

describe('sumCents', () => {
  it('adds line amounts, including discounts', () => {
    expect(sumCents([27625, 1200, 7500, -2500])).toBe(33825);
    expect(sumCents([])).toBe(0);
  });

  it('refuses a fraction of a cent', () => {
    expect(() => sumCents([100, 0.5])).toThrow();
  });
});
