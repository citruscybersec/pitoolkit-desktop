// Checking what the PI typed on the export screen.

function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(year, month - 1, day);
  return check.getFullYear() === year && check.getMonth() === month - 1 && check.getDate() === day;
}

/** What is wrong with a billing date range, in plain words, or null if it can be used. */
export function billingRangeProblem(from: string, to: string): string | null {
  if (from === '' || to === '') return 'Choose both a first and a last day.';
  if (!isRealDate(from) || !isRealDate(to)) return 'Enter both days as real dates.';
  if (from > to) return 'The first day must be on or before the last day.';
  return null;
}
