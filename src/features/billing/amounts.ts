// The arithmetic of billing, in whole numbers only.
//
// Money is whole cents and durations whole minutes. No amount ever passes
// through a fraction: a time entry's amount is worked out from its minutes
// and its hourly rate with integer division, and every total is a sum of
// those line amounts.

/** The longest single time entry: 24 hours. Longer work is recorded one day at a time. */
export const MAX_ENTRY_MINUTES = 24 * 60;

/** The highest hourly rate accepted: $10,000.00. Anything above is a typing mistake. */
export const MAX_RATE_CENTS = 1_000_000;

/** The largest single expense or invoice line, either way: $1,000,000.00. */
export const MAX_AMOUNT_CENTS = 100_000_000;

/**
 * The amount for a time entry: minutes × hourly rate ÷ 60, rounded to the
 * nearest cent, with a half cent rounded up. Worked out with whole numbers
 * only, so the same entry always gives the same amount.
 *
 * The database works out the same figure as `(minutes * rate_cents + 30) / 60`
 * (see `TIME_AMOUNT_SQL` in repo.ts); a test checks that the two agree.
 */
export function timeAmountCents(minutes: number, rateCents: number): number {
  if (!Number.isSafeInteger(minutes) || minutes < 0) throw new Error('The duration must be a whole number of minutes.');
  if (!Number.isSafeInteger(rateCents) || rateCents < 0) throw new Error('The hourly rate must be a whole number of cents.');
  const product = minutes * rateCents;
  if (!Number.isSafeInteger(product)) throw new Error('This amount is too large to work out.');
  const remainder = product % 60;
  return (product - remainder) / 60 + (remainder >= 30 ? 1 : 0);
}

/** Adds whole-cent amounts, refusing anything that is not a whole number. */
export function sumCents(amounts: readonly number[]): number {
  let total = 0;
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount)) throw new Error('An amount is not a whole number of cents.');
    total += amount;
  }
  if (!Number.isSafeInteger(total)) throw new Error('This total is too large to work out.');
  return total;
}
