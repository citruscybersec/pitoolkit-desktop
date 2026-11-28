import { describe, expect, it } from 'vitest';

import { billingRangeProblem } from './rules';

describe('billingRangeProblem', () => {
  it('accepts a range, a single day, and a range across a leap day', () => {
    expect(billingRangeProblem('2026-03-01', '2026-03-31')).toBeNull();
    expect(billingRangeProblem('2026-03-01', '2026-03-01')).toBeNull();
    expect(billingRangeProblem('2028-02-29', '2028-03-01')).toBeNull();
  });

  it('asks for both days', () => {
    expect(billingRangeProblem('', '2026-03-31')).toMatch(/both/);
    expect(billingRangeProblem('2026-03-01', '')).toMatch(/both/);
  });

  it('refuses a day that does not exist, and a range that runs backwards', () => {
    expect(billingRangeProblem('2026-02-30', '2026-03-31')).toMatch(/real dates/);
    expect(billingRangeProblem('2026-03-01', 'soon')).toMatch(/real dates/);
    expect(billingRangeProblem('2026-04-01', '2026-03-31')).toMatch(/on or before/);
  });
});
