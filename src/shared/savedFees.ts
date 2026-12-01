// The extra fees a service job's form offers in one click ("Out of county"),
// each with a usual amount the PI can still change on the job. Kept as one
// setting (`SERVICE_EXTRA_FEES`), edited in Settings › Defaults.

import { getSetting, SERVICE_EXTRA_FEES, setSetting } from '../lib/settings';

export interface SavedFee {
  name: string;
  /** Whole cents, or null when there is no usual amount and it is typed each time. */
  amountCents: number | null;
}

/** Offered once, while the list has never been saved; the PI can take them or leave them. */
export const SUGGESTED_FEES: readonly SavedFee[] = [
  { name: 'Out of county', amountCents: null },
  { name: 'Rush', amountCents: null },
  { name: 'Additional address', amountCents: null },
];

export const MAX_SAVED_FEES = 20;
export const MAX_SAVED_FEE_NAME = 100;
/** Largest usual amount, in cents ($100,000.00): catches a slipped decimal point. */
export const MAX_SAVED_FEE_CENTS = 10_000_000;

/**
 * The saved list, or `null` when it has never been saved (so the suggestions
 * have not yet been offered). A value that cannot be read gives an empty list.
 */
export async function loadSavedFees(): Promise<SavedFee[] | null> {
  const stored = await getSetting(SERVICE_EXTRA_FEES);
  if (stored === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is { name: unknown; amountCents: unknown } => item !== null && typeof item === 'object')
    .map((item) => ({
      name: typeof item.name === 'string' ? item.name.trim() : '',
      amountCents: Number.isSafeInteger(item.amountCents) && (item.amountCents as number) > 0 ? (item.amountCents as number) : null,
    }))
    .filter((item) => item.name !== '');
}

/** What is wrong with a list before it is saved, as one sentence, or null. */
export function savedFeesProblem(fees: readonly SavedFee[]): string | null {
  if (fees.length > MAX_SAVED_FEES) return `Keep the list to ${MAX_SAVED_FEES} fees or fewer.`;
  const seen = new Set<string>();
  for (const [index, fee] of fees.entries()) {
    const which = `fee ${index + 1}`;
    const name = fee.name.trim();
    if (name === '') return `Enter a name for ${which}, or remove it.`;
    if (name.length > MAX_SAVED_FEE_NAME) return `The name of ${which} is too long. Keep it under ${MAX_SAVED_FEE_NAME} characters.`;
    if (seen.has(name.toLowerCase())) return `“${name}” is in the list twice. Remove one of them.`;
    seen.add(name.toLowerCase());
    if (fee.amountCents !== null && (!Number.isSafeInteger(fee.amountCents) || fee.amountCents <= 0)) {
      return `The usual amount of “${name}” must be more than zero, or left empty.`;
    }
    if (fee.amountCents !== null && fee.amountCents > MAX_SAVED_FEE_CENTS) return `The usual amount of “${name}” is more than $100,000.00. Check the amount.`;
  }
  return null;
}

/** Saves the list, names trimmed. An empty list is saved too: the suggestions are then not offered again. */
export async function saveSavedFees(fees: readonly SavedFee[]): Promise<SavedFee[]> {
  const problem = savedFeesProblem(fees);
  if (problem) throw new Error(problem);
  const clean = fees.map((fee) => ({ name: fee.name.trim(), amountCents: fee.amountCents }));
  await setSetting(SERVICE_EXTRA_FEES, JSON.stringify(clean));
  return clean;
}
