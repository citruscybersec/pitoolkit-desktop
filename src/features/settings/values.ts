// Checking what the PI typed on the Settings screen, before anything is saved.
// Money is whole cents, the invoice number a whole number of 1 or more, and
// text is stored trimmed.

export interface BusinessValues {
  businessName: string;
  investigatorName: string;
  licenseNumber: string;
  address: string;
  phone: string;
  email: string;
}

export interface DefaultsValues {
  /** Whole cents, or `null` when the box is empty or not an amount. */
  hourlyRateCents: number | null;
  serviceFeeCents: number | null;
  parentFolder: string;
  invoicePrefix: string;
  /** As typed. */
  invoiceNext: string;
}

export type Problems<T> = Partial<Record<keyof T, string>>;

/** Largest amount accepted, in cents ($1,000,000.00): catches a slipped decimal point. */
export const MAX_CENTS = 100_000_000;
export const MAX_INVOICE_PREFIX = 20;

const LIMITS: Record<keyof BusinessValues, [number, string]> = {
  businessName: [200, 'The business name'],
  investigatorName: [200, 'The investigator name'],
  licenseNumber: [100, 'The license number'],
  address: [500, 'The address'],
  phone: [50, 'The phone number'],
  email: [200, 'The email address'],
};

export function cleanBusiness(values: BusinessValues): BusinessValues {
  return {
    businessName: values.businessName.trim(),
    investigatorName: values.investigatorName.trim(),
    licenseNumber: values.licenseNumber.trim(),
    address: values.address.trim(),
    phone: values.phone.trim(),
    email: values.email.trim(),
  };
}

export function validateBusiness(values: BusinessValues): Problems<BusinessValues> {
  const clean = cleanBusiness(values);
  const problems: Problems<BusinessValues> = {};
  for (const key of Object.keys(LIMITS) as (keyof BusinessValues)[]) {
    const [max, name] = LIMITS[key];
    if (clean[key].length > max) problems[key] = `${name} can be at most ${max} characters.`;
  }
  if (!problems.email && clean.email !== '' && !/^[^\s@]+@[^\s@]+$/.test(clean.email)) {
    problems.email = 'Enter an email address like name@example.com, or leave it empty.';
  }
  return problems;
}

/** Reads the invoice number box. `null` for an empty box, `'invalid'` for anything that is not a whole number of 1 or more. */
export function parseInvoiceNumber(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 1 ? value : 'invalid';
}

function checkAmount(cents: number | null, what: string): string | null {
  if (cents === null) return `Enter ${what} in dollars, like 95.00. Use 0 if there is none.`;
  if (cents < 0) return `${capitalise(what)} cannot be below zero.`;
  if (cents > MAX_CENTS) return `${capitalise(what)} is too large. Check the decimal point.`;
  return null;
}

/**
 * The hourly rate where it may be left empty (the first-start guide): the
 * problem with it in words, or `null`. Settings › Defaults asks for a number.
 */
export function optionalHourlyRateProblem(cents: number | null): string | null {
  return cents === null ? null : checkAmount(cents, 'an hourly rate');
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * `loadedInvoiceNext` is the number that was on screen when the screen
 * opened; an empty box is only acceptable if there was none then.
 */
/** With `billing` false (the Billing section is off, so its boxes are hidden), only what is shown is checked. */
export function validateDefaults(
  values: DefaultsValues,
  loadedInvoiceNext: number | null,
  { billing = true }: { billing?: boolean } = {},
): Problems<DefaultsValues> {
  const problems: Problems<DefaultsValues> = {};
  if (!billing) return problems;
  const rate = checkAmount(values.hourlyRateCents, 'an hourly rate');
  if (rate) problems.hourlyRateCents = rate;
  const fee = checkAmount(values.serviceFeeCents, 'a service fee');
  if (fee) problems.serviceFeeCents = fee;
  if (values.invoicePrefix.trim().length > MAX_INVOICE_PREFIX) {
    problems.invoicePrefix = `The prefix can be at most ${MAX_INVOICE_PREFIX} characters.`;
  }
  const next = parseInvoiceNumber(values.invoiceNext);
  if (next === 'invalid') {
    problems.invoiceNext = 'Enter a whole number of 1 or more, like 1001. Letters, decimals and negative numbers are not allowed.';
  } else if (next === null && loadedInvoiceNext !== null) {
    problems.invoiceNext = 'Enter the number the next invoice should have, a whole number of 1 or more.';
  }
  return problems;
}

export function hasProblems(problems: object): boolean {
  return Object.keys(problems).length > 0;
}
