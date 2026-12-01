// The rules a service job follows, kept apart from the database so the forms
// and the repo check exactly the same things.
//
// What the PI types into the record (times, addresses, names, the
// description of the person served) is evidence. Nothing here trims, tidies
// or reformats it: a value is either accepted exactly as typed or refused
// with a plain explanation.

export const SERVICE_STATUSES = ['open', 'served', 'not_served', 'cancelled'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const SERVICE_STATUS_LABELS: Record<ServiceStatus, string> = {
  open: 'Open',
  served: 'Served',
  not_served: 'Not served',
  cancelled: 'Cancelled',
};

export const SERVICE_METHODS = ['personal', 'substituted', 'posting', 'mail', 'other'] as const;
export type ServiceMethod = (typeof SERVICE_METHODS)[number];

export const SERVICE_METHOD_LABELS: Record<ServiceMethod, string> = {
  personal: 'Personal service',
  substituted: 'Substituted service',
  posting: 'Posting',
  mail: 'Mail',
  other: 'Other',
};

export const ATTEMPT_OUTCOMES = ['served', 'no_answer', 'not_at_address', 'refused', 'bad_address', 'other'] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];

export const ATTEMPT_OUTCOME_LABELS: Record<AttemptOutcome, string> = {
  served: 'Served',
  no_answer: 'No answer',
  not_at_address: 'Not at address',
  refused: 'Refused',
  bad_address: 'Bad address',
  other: 'Other',
};

/** Longest text accepted in each kind of box. Longer text is refused, never cut short. */
export const LIMITS = {
  name: 200,
  address: 1000,
  documents: 4000,
  longText: 8000,
} as const;

/** The details of a job that the add and edit form writes. */
export interface JobInput {
  recipientName: string;
  recipientContactId: number | null;
  documents: string;
  serviceAddress: string;
  /** Serve-by date, `YYYY-MM-DD`, or null. */
  deadline: string | null;
  /** The date the matter is to be heard in court, `YYYY-MM-DD`, or null. */
  courtDate: string | null;
  instructions: string;
  /** Whole cents, 0 or more. */
  feeCents: number;
  /**
   * The job's extra fees, in order: an `id` for one already saved. Leave out
   * to keep them as they are.
   */
  extraFees?: ExtraFeeInput[];
}

/** An extra fee on a service job, such as out-of-county work. */
export interface ExtraFeeInput {
  id?: number;
  name: string;
  /** Whole cents, more than 0. */
  amountCents: number;
}

export const MAX_EXTRA_FEE_NAME = 100;
/** Largest extra fee accepted, in cents ($100,000.00): catches a slipped decimal point. */
export const MAX_EXTRA_FEE_CENTS = 10_000_000;
export const MAX_EXTRA_FEES = 20;

/** What is wrong with a job's extra fees, as one sentence, or null. */
export function extraFeesProblem(fees: readonly ExtraFeeInput[] | undefined): string | null {
  if (fees === undefined) return null;
  if (fees.length > MAX_EXTRA_FEES) return `A job can have at most ${MAX_EXTRA_FEES} extra fees.`;
  for (const [index, fee] of fees.entries()) {
    const which = fees.length === 1 ? 'the extra fee' : `extra fee ${index + 1}`;
    if (fee.name.trim() === '') return `Enter a name for ${which}, for example “Out of county”.`;
    if (fee.name.trim().length > MAX_EXTRA_FEE_NAME) return `The name of ${which} is too long. Keep it under ${MAX_EXTRA_FEE_NAME} characters.`;
    if (!Number.isSafeInteger(fee.amountCents) || fee.amountCents <= 0) {
      return `Enter the amount of ${which} in dollars and cents, like 25.00. It must be more than zero.`;
    }
    if (fee.amountCents > MAX_EXTRA_FEE_CENTS) return `The amount of ${which} is more than $100,000.00. Check the amount.`;
  }
  return null;
}

export interface AttemptInput {
  /** Local wall-clock time, `YYYY-MM-DDTHH:MM`, as typed. */
  attemptedAt: string;
  address: string;
  outcome: AttemptOutcome;
  notes: string;
}

/** What "Record service" writes. */
export interface ServiceRecordInput {
  /** Local wall-clock time, `YYYY-MM-DDTHH:MM`, as typed. */
  servedAt: string;
  servedTo: string;
  servedRelationship: string;
  /** `''` until chosen; a served job must have one. */
  servedMethod: ServiceMethod | '';
  servedAddress: string;
  servedDescription: string;
}

export type Problems<T> = Partial<Record<keyof T, string>>;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function realDate(year: string, month: string, day: string): boolean {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  const match = DATE.exec(value);
  return match !== null && realDate(match[1], match[2], match[3]);
}

/** True for a real local date and time written `YYYY-MM-DDTHH:MM`. */
export function isLocalDateTime(value: string): boolean {
  const match = DATE_TIME.exec(value);
  return (
    match !== null && realDate(match[1], match[2], match[3]) && Number(match[4]) <= 23 && Number(match[5]) <= 59
  );
}

const blank = (value: string) => value.trim() === '';

function tooLong(value: string, limit: number, what: string): string | undefined {
  return value.length > limit
    ? `The ${what} is too long (${value.length.toLocaleString('en-US')} characters). Keep it under ${limit.toLocaleString('en-US')}.`
    : undefined;
}

function compact<T>(problems: Problems<T>): Problems<T> {
  for (const key of Object.keys(problems) as (keyof T)[]) {
    if (problems[key] === undefined) delete problems[key];
  }
  return problems;
}

/** The first problem in a set, for an error thrown by the repo. */
export function firstProblem<T>(problems: Problems<T>): string | null {
  const values = Object.values(problems) as (string | undefined)[];
  return values.find((value) => value !== undefined) ?? null;
}

export function jobProblems(input: JobInput): Problems<JobInput> {
  return compact<JobInput>({
    recipientName: blank(input.recipientName)
      ? 'Enter the name of the person or business to be served.'
      : tooLong(input.recipientName, LIMITS.name, 'recipient name'),
    recipientContactId:
      input.recipientContactId !== null && !Number.isSafeInteger(input.recipientContactId)
        ? 'The linked contact is not valid. Choose the contact again.'
        : undefined,
    documents: tooLong(input.documents, LIMITS.documents, 'list of documents'),
    serviceAddress: tooLong(input.serviceAddress, LIMITS.address, 'service address'),
    deadline:
      input.deadline !== null && !isIsoDate(input.deadline)
        ? 'Enter the serve-by date as a real date, or leave it empty.'
        : undefined,
    courtDate:
      input.courtDate !== null && !isIsoDate(input.courtDate)
        ? 'Enter the court date as a real date, or leave it empty.'
        : undefined,
    instructions: tooLong(input.instructions, LIMITS.longText, 'instructions'),
    feeCents:
      !Number.isSafeInteger(input.feeCents) || input.feeCents < 0
        ? 'Enter the flat fee in dollars and cents. Enter 0 if there is no fee.'
        : undefined,
    extraFees: extraFeesProblem(input.extraFees) ?? undefined,
  });
}

export function attemptProblems(input: AttemptInput): Problems<AttemptInput> {
  return compact<AttemptInput>({
    attemptedAt: blank(input.attemptedAt)
      ? 'Enter the date and time of the attempt.'
      : !isLocalDateTime(input.attemptedAt)
        ? 'Enter the date and time of the attempt in full, including the time.'
        : undefined,
    address: tooLong(input.address, LIMITS.address, 'address'),
    outcome: ATTEMPT_OUTCOMES.includes(input.outcome) ? undefined : 'Choose what happened at this attempt.',
    notes: tooLong(input.notes, LIMITS.longText, 'notes'),
  });
}

/**
 * Problems that stop a service record from being saved. `firstAttemptAt`
 * is the earliest attempt's time, or null when there are no attempts.
 */
export function serviceRecordProblems(
  input: ServiceRecordInput,
  firstAttemptAt: string | null,
): Problems<ServiceRecordInput> {
  let servedAt: string | undefined;
  if (blank(input.servedAt)) servedAt = 'Enter the date and time the papers were served.';
  else if (!isLocalDateTime(input.servedAt)) servedAt = 'Enter the date and time of service in full, including the time.';
  else if (firstAttemptAt !== null && input.servedAt < firstAttemptAt) {
    servedAt = `The time of service is earlier than the first attempt (${describeDateTime(firstAttemptAt)}). Check both times. Papers cannot be served before the first attempt.`;
  }
  return compact<ServiceRecordInput>({
    servedAt,
    servedMethod:
      input.servedMethod === ''
        ? 'Choose how the papers were served.'
        : SERVICE_METHODS.includes(input.servedMethod)
          ? undefined
          : 'Choose how the papers were served from the list.',
    servedTo: tooLong(input.servedTo, LIMITS.name, 'name of the person served'),
    servedRelationship: tooLong(input.servedRelationship, LIMITS.name, 'relationship'),
    servedAddress: tooLong(input.servedAddress, LIMITS.address, 'address'),
    servedDescription: tooLong(input.servedDescription, LIMITS.longText, 'description'),
  });
}

/**
 * Things worth a second look that do not stop the save: service after the
 * serve-by date, or a time still in the future. `now` is local `YYYY-MM-DDTHH:MM`.
 */
export function serviceRecordWarnings(servedAt: string, deadline: string | null, now: string): string[] {
  if (!isLocalDateTime(servedAt)) return [];
  const warnings: string[] = [];
  if (deadline !== null && isIsoDate(deadline) && servedAt.slice(0, 10) > deadline) {
    warnings.push(`This is after the serve-by date (${describeDate(deadline)}). You can still save it.`);
  }
  if (servedAt > now) {
    warnings.push('This time is in the future. Check the date and time before saving.');
  }
  return warnings;
}

export function notServedProblem(notes: string): string | null {
  if (blank(notes)) return 'Describe the efforts made to serve the papers, for example the attempts and any inquiries.';
  return tooLong(notes, LIMITS.longText, 'notes') ?? null;
}

export function cancelProblem(notes: string): string | null {
  return tooLong(notes, LIMITS.longText, 'notes') ?? null;
}

/** The time and address an attempt with the outcome "served" carries into the service record. */
export function carryOverFromAttempt(
  attempt: Pick<AttemptInput, 'attemptedAt' | 'address'>,
  current: ServiceRecordInput,
): ServiceRecordInput {
  return { ...current, servedAt: attempt.attemptedAt, servedAddress: attempt.address };
}

/** The status a job may move to from where it is now. */
export function allowedActions(status: ServiceStatus): {
  recordService: boolean;
  editService: boolean;
  markNotServed: boolean;
  cancel: boolean;
  reopen: boolean;
} {
  return {
    recordService: status === 'open',
    editService: status === 'served',
    markNotServed: status === 'open',
    cancel: status === 'open',
    reopen: status !== 'open',
  };
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * `2026-11-27` → `Friday, November 27, 2026`. Written out in full and in the
 * same form on every computer, so a summary cannot be misread. Anything that
 * is not a real date is returned exactly as stored.
 */
export function describeDate(value: string): string {
  const match = DATE.exec(value);
  if (!match || !realDate(match[1], match[2], match[3])) return value;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]}, ${MONTHS[m - 1]} ${d}, ${y}`;
}

/** `2026-11-27T14:05` → `Friday, November 27, 2026 at 2:05 PM`. Anything unreadable is returned exactly as stored. */
export function describeDateTime(value: string): string {
  if (!isLocalDateTime(value)) return value;
  const hour = Number(value.slice(11, 13));
  const minute = value.slice(14, 16);
  const clock = `${hour % 12 === 0 ? 12 : hour % 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
  return `${describeDate(value.slice(0, 10))} at ${clock}`;
}
