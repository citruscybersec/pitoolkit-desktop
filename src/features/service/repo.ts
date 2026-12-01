// Service jobs and their attempts: `service_jobs` and `service_attempts`.
//
// Text the PI typed is stored exactly as typed. Every write is a single
// statement; where a rule depends on other rows (the first attempt, the
// billed fee) it is written into that statement's WHERE clause, so the
// check and the write cannot drift apart.
//
// `invoice_id` belongs to billing. This file reads it and never
// writes it.

import { getDb, isForeignKeyViolation } from '../../lib/db';
import { asSentence, errorMessage, PartlySavedError } from '../../lib/errors';
import { formatMoney } from '../../lib/format';
import { describeError, log } from '../../lib/log';
import { extraFeesFrom, extraFeesSql, type ExtraFee } from '../billing/repo';
import type { CalendarEvent } from '../../shared/feature';
import type { Created } from '../../shared/arrivalNotice';
import {
  ATTEMPT_OUTCOMES,
  extraFeesProblem,
  SERVICE_METHODS,
  SERVICE_STATUSES,
  attemptProblems,
  cancelProblem,
  describeDateTime,
  firstProblem,
  isIsoDate,
  jobProblems,
  notServedProblem,
  serviceRecordProblems,
  type AttemptInput,
  type AttemptOutcome,
  type ExtraFeeInput,
  type JobInput,
  type ServiceMethod,
  type ServiceRecordInput,
  type ServiceStatus,
} from './rules';

export interface ServiceJob {
  id: number;
  caseId: number;
  /** The case's title, read alongside the job. */
  caseTitle: string;
  recipientName: string;
  recipientContactId: number | null;
  documents: string;
  serviceAddress: string;
  /** Serve-by date, `YYYY-MM-DD`. */
  deadline: string | null;
  /** The date the matter is to be heard in court, `YYYY-MM-DD`. */
  courtDate: string | null;
  instructions: string;
  status: ServiceStatus;
  /** Local `YYYY-MM-DDTHH:MM`, as typed. */
  servedAt: string | null;
  servedTo: string;
  servedRelationship: string;
  servedMethod: ServiceMethod | '';
  servedAddress: string;
  servedDescription: string;
  outcomeNotes: string;
  feeCents: number;
  /** Extra fees, in order. Each is its own line on the invoice, under the fee; they go on and off it with the job. */
  extraFees: ExtraFee[];
  /** Set by billing only. A billed job's fee and extra fees cannot change. */
  invoiceId: number | null;
  /** The invoice's number, read alongside the job. */
  invoiceNumber: string | null;
  /** UTC from SQLite, housekeeping only. */
  createdAt: string;
  attemptCount: number;
  /** The earliest attempt's time, or null when there are none. */
  firstAttemptAt: string | null;
}

export interface ServiceAttempt {
  id: number;
  jobId: number;
  /** 1 for the earliest attempt, and so on. */
  number: number;
  /** Local `YYYY-MM-DDTHH:MM`, as typed. */
  attemptedAt: string;
  address: string;
  outcome: AttemptOutcome;
  notes: string;
  createdAt: string;
}

/** Thrown when the job a screen is showing has been deleted. */
export class ServiceJobMissingError extends Error {
  constructor() {
    super('This service job no longer exists. It may have been deleted in another window.');
    this.name = 'ServiceJobMissingError';
  }
}

/** Thrown when the attempt being changed has been deleted. */
export class ServiceAttemptMissingError extends Error {
  constructor() {
    super('This attempt no longer exists. It may have been deleted in another window. The list has been refreshed.');
    this.name = 'ServiceAttemptMissingError';
  }
}

const SELECT_JOB = `SELECT j.id, j.case_id AS caseId, c.title AS caseTitle, j.recipient_name AS recipientName,
  j.recipient_contact_id AS recipientContactId, j.documents, j.service_address AS serviceAddress, j.deadline,
  j.court_date AS courtDate, j.instructions, j.status, j.served_at AS servedAt, j.served_to AS servedTo,
  j.served_relationship AS servedRelationship, j.served_method AS servedMethod, j.served_address AS servedAddress,
  j.served_description AS servedDescription, j.outcome_notes AS outcomeNotes, j.fee_cents AS feeCents,
  j.invoice_id AS invoiceId, i.number AS invoiceNumber, j.created_at AS createdAt, ${extraFeesSql('j')} AS extrasJson,
  (SELECT COUNT(*) FROM service_attempts a WHERE a.job_id = j.id) AS attemptCount,
  (SELECT MIN(a.attempted_at) FROM service_attempts a WHERE a.job_id = j.id) AS firstAttemptAt
FROM service_jobs j
JOIN cases c ON c.id = j.case_id
LEFT JOIN invoices i ON i.id = j.invoice_id`;

const SELECT_ATTEMPT = `SELECT id, job_id AS jobId, attempted_at AS attemptedAt, address, outcome, notes,
  created_at AS createdAt
FROM service_attempts`;

type JobRow = Omit<ServiceJob, 'extraFees'> & { extrasJson: string | null };

/** Guards against values the schema allows but the types do not (a row written by hand). */
function normaliseJob({ extrasJson, ...row }: JobRow): ServiceJob {
  return {
    ...row,
    extraFees: extraFeesFrom(extrasJson),
    status: SERVICE_STATUSES.includes(row.status) ? row.status : 'open',
    servedMethod: row.servedMethod === '' || SERVICE_METHODS.includes(row.servedMethod) ? row.servedMethod : 'other',
    attemptCount: Number(row.attemptCount),
  };
}

function checkId(id: number, what: string) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`The ${what} number is not valid.`);
}

function requireValid(problem: string | null) {
  if (problem !== null) throw new Error(problem);
}

// ---------------------------------------------------------------- Jobs

/** A case's jobs: open ones first, soonest serve-by date first, then the rest newest first. */
export async function listJobsForCase(caseId: number): Promise<ServiceJob[]> {
  checkId(caseId, 'case');
  const db = await getDb();
  const rows = await db.select<JobRow>(
    `${SELECT_JOB} WHERE j.case_id = $1
     ORDER BY CASE j.status WHEN 'open' THEN 0 ELSE 1 END,
       CASE WHEN j.status = 'open' THEN j.deadline IS NULL END, CASE WHEN j.status = 'open' THEN j.deadline END,
       j.id DESC`,
    [caseId],
  );
  return rows.map(normaliseJob);
}

/**
 * Every open job on every case that is not closed, soonest serve-by date
 * first; jobs with no date last. Jobs on a closed case are left out, the
 * same rule as the calendar and Today; the case's own Service of process tab still
 * lists them (`listJobsForCase`).
 */
export async function listOpenJobs(): Promise<ServiceJob[]> {
  const db = await getDb();
  const rows = await db.select<JobRow>(
    `${SELECT_JOB} WHERE j.status = 'open' AND c.status <> 'closed' ORDER BY j.deadline IS NULL, j.deadline, j.id`,
  );
  return rows.map(normaliseJob);
}

export async function getJob(id: number): Promise<ServiceJob | null> {
  checkId(id, 'job');
  const db = await getDb();
  const rows = await db.select<JobRow>(`${SELECT_JOB} WHERE j.id = $1`, [id]);
  return rows.length > 0 ? normaliseJob(rows[0]) : null;
}

async function mustGetJob(id: number): Promise<ServiceJob> {
  const job = await getJob(id);
  if (!job) throw new ServiceJobMissingError();
  return job;
}

/**
 * Adds a job. When the job is saved but its extra fees are not, the job is
 * returned with a `warning` for the PI, and the failure is logged.
 */
export async function createJob(caseId: number, input: JobInput): Promise<Created<ServiceJob>> {
  checkId(caseId, 'case');
  requireValid(firstProblem(jobProblems(input)));
  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      `INSERT INTO service_jobs (case_id, recipient_name, recipient_contact_id, documents, service_address,
         deadline, instructions, fee_cents, court_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        caseId,
        input.recipientName,
        input.recipientContactId,
        input.documents,
        input.serviceAddress,
        input.deadline,
        input.instructions,
        input.feeCents,
        input.courtDate,
      ],
    );
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw new Error('The job was not saved: its case or the linked contact no longer exists. Reload the case and try again.');
    }
    throw error;
  }
  const id = result.lastInsertId;
  let warning: string | undefined;
  if (input.extraFees !== undefined && input.extraFees.length > 0) {
    try {
      await writeExtraFees(id, input.extraFees);
    } catch (error) {
      // The job itself is saved, and a form that saw an error would add it
      // again. So the form closes as usual and the job's page, where the PI
      // lands next, says the fees are missing.
      log.warn('Extra fees not saved with the new service job', { jobId: id, error: describeError(error) });
      warning = EXTRA_FEES_NOT_SAVED;
    }
  }
  const created = await getJob(id);
  if (!created) throw new Error('The job was saved but could not be read back. Reopen the case’s Service of process tab to find it.');
  if (warning !== undefined && created.extraFees.length > 0) warning = EXTRA_FEES_PARTLY_SAVED;
  return warning === undefined ? created : { ...created, warning };
}

/** Said on the job's page when a new job's extra fees could not be saved. */
export const EXTRA_FEES_NOT_SAVED = 'The job was added, but its extra fees were not saved. Add them with Edit job.';
/** Said instead when some of them were saved. */
export const EXTRA_FEES_PARTLY_SAVED =
  'The job was added, but its extra fees may not all have been saved. Check them below and correct them with Edit job.';

const sameFees = (saved: readonly ExtraFee[], wanted: readonly ExtraFeeInput[]) =>
  saved.length === wanted.length &&
  saved.every((fee, n) => fee.name === wanted[n].name.trim() && fee.amountCents === wanted[n].amountCents && (wanted[n].id === undefined || wanted[n].id === fee.id));

/**
 * Makes a job's extra fees exactly `wanted`, in that order. Three statements,
 * each whole on its own and each refused in SQL once the job is on an
 * invoice: change the ones kept, add the new ones, then take away the rest.
 * A failure part-way leaves a fee too many rather than one missing, and says
 * so. Nothing is written when the fees are unchanged.
 */
async function writeExtraFees(jobId: number, wanted: readonly ExtraFeeInput[]): Promise<void> {
  requireValid(extraFeesProblem(wanted));
  const before = await mustGetJob(jobId);
  if (sameFees(before.extraFees, wanted)) return;
  if (before.invoiceId !== null) {
    throw new Error(`The extra fees were not changed: ${onInvoice(before)}, where they are printed. ${TAKE_OFF_FIRST}`);
  }
  const list = JSON.stringify(
    wanted.map((fee, n) => ({ id: fee.id ?? null, name: fee.name.trim(), amountCents: fee.amountCents, sortOrder: n + 1 })),
  );
  const unbilled = 'EXISTS (SELECT 1 FROM service_jobs WHERE id = $1 AND invoice_id IS NULL)';
  const field = (name: string) =>
    `(SELECT json_extract(w.value, '$.${name}') FROM json_each($2) w WHERE json_extract(w.value, '$.id') = service_job_fees.id)`;
  const db = await getDb();
  try {
    await db.execute(
      `UPDATE service_job_fees SET name = ${field('name')}, amount_cents = ${field('amountCents')}, sort_order = ${field('sortOrder')}
       WHERE job_id = $1 AND id IN (SELECT json_extract(value, '$.id') FROM json_each($2)) AND ${unbilled}`,
      [jobId, list],
    );
    await db.execute(
      `INSERT INTO service_job_fees (job_id, name, amount_cents, sort_order)
       SELECT $1, json_extract(value, '$.name'), json_extract(value, '$.amountCents'), json_extract(value, '$.sortOrder')
       FROM json_each($2) WHERE json_extract(value, '$.id') IS NULL AND ${unbilled}`,
      [jobId, list],
    );
    // Only the fees the job had before that are no longer wanted: never one just added.
    const kept = new Set(wanted.map((fee) => fee.id).filter((id) => id !== undefined));
    const gone = before.extraFees.map((fee) => fee.id).filter((id) => !kept.has(id));
    if (gone.length > 0) {
      await db.execute(
        `DELETE FROM service_job_fees WHERE job_id = $1 AND ${unbilled} AND id IN (SELECT value FROM json_each($2))`,
        [jobId, JSON.stringify(gone)],
      );
    }
  } catch (error) {
    throw new Error(
      `The extra fees may not all have been saved: ${asSentence(errorMessage(error))} Check them on the job’s page and correct them with Edit job.`,
      { cause: error },
    );
  }
  const after = await mustGetJob(jobId);
  // Put on an invoice in the moment between the check and the writes: each
  // statement after that was refused, so some changes may have been made.
  if (!sameFees(after.extraFees, wanted) && after.invoiceId !== null) {
    const unchanged = sameFees(after.extraFees, before.extraFees.map(({ id, name, amountCents }) => ({ id, name, amountCents })));
    const now =
      after.extraFees.length === 0
        ? 'no extra fees'
        : `these extra fees: ${after.extraFees.map((fee) => `${fee.name} ${formatMoney(fee.amountCents)}`).join(', ')}`;
    throw new Error(
      unchanged
        ? `The extra fees were not changed: the job was put on ${invoiceName(after)} while it was being saved. ${TAKE_OFF_FIRST}`
        : `Only some of the extra fee changes were made: the job was put on ${invoiceName(after)} while it was being saved. It now has ${now}. ${TAKE_OFF_FIRST}`,
    );
  }
}

const TAKE_OFF_FIRST = 'While the invoice is a draft, you can take the job off it and then change them.';
const invoiceName = (job: ServiceJob) => `invoice${job.invoiceNumber ? ` ${job.invoiceNumber}` : ''}`;
const onInvoice = (job: ServiceJob) => `the job is on ${invoiceName(job)}`;

function billedFeesMessage(job: ServiceJob): string {
  return `This job is on invoice${job.invoiceNumber ? ` ${job.invoiceNumber}` : ''}, so its extra fees cannot be changed: they are printed on the invoice. While the invoice is a draft, you can take the job off it and then change them.`;
}

/**
 * Changes a job's details. A billed job keeps its fee and its recipient's
 * name, both printed on the invoice: the statement only matches when the job
 * is unbilled or both are unchanged.
 */
export async function updateJob(id: number, input: JobInput): Promise<ServiceJob> {
  checkId(id, 'job');
  requireValid(firstProblem(jobProblems(input)));
  if (input.extraFees !== undefined) {
    // A billed job's extra fees are printed on the invoice: refuse before anything is written.
    const before = await mustGetJob(id);
    if (before.invoiceId !== null && !sameFees(before.extraFees, input.extraFees)) {
      throw new Error(`${billedFeesMessage(before)} None of your changes were saved.`);
    }
  }
  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      `UPDATE service_jobs SET recipient_name = $1, recipient_contact_id = $2, documents = $3, service_address = $4,
         deadline = $5, instructions = $6, fee_cents = $7, court_date = $9
       WHERE id = $8 AND (invoice_id IS NULL OR (fee_cents = $7 AND recipient_name = $1))`,
      [
        input.recipientName,
        input.recipientContactId,
        input.documents,
        input.serviceAddress,
        input.deadline,
        input.instructions,
        input.feeCents,
        id,
        input.courtDate,
      ],
    );
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw new Error('The changes were not saved: the linked contact no longer exists. Choose the contact again.');
    }
    throw error;
  }
  if (result.rowsAffected === 0) {
    const job = await mustGetJob(id);
    if (job.invoiceId !== null) {
      const what =
        job.feeCents !== input.feeCents && job.recipientName !== input.recipientName
          ? 'its fee and the recipient’s name'
          : job.recipientName !== input.recipientName
            ? 'the recipient’s name'
            : 'its fee';
      throw new Error(
        `This job is on invoice${job.invoiceNumber ? ` ${job.invoiceNumber}` : ''}, so ${what} cannot be changed: they are printed on the invoice. None of your changes were saved. While the invoice is a draft, you can take the job off it and then change them.`,
      );
    }
    throw new Error('The changes could not be saved. Please try again.');
  }
  if (input.extraFees !== undefined) {
    try {
      await writeExtraFees(id, input.extraFees);
    } catch (error) {
      throw new PartlySavedError(`The job’s other details were saved. ${asSentence(errorMessage(error))}`, { cause: error });
    }
  }
  return mustGetJob(id);
}

/** Deletes a job and its attempts. A billed job cannot be deleted. */
export async function deleteJob(id: number): Promise<void> {
  checkId(id, 'job');
  const db = await getDb();
  const result = await db.execute('DELETE FROM service_jobs WHERE id = $1 AND invoice_id IS NULL', [id]);
  if (result.rowsAffected === 0) {
    const job = await getJob(id);
    if (!job) return; // Already gone, which is what was asked for.
    throw new Error(
      `This job is on invoice${job.invoiceNumber ? ` ${job.invoiceNumber}` : ''}, so it cannot be deleted. While the invoice is a draft, you can take the job off it first.`,
    );
  }
}

// ---------------------------------------------------------------- Status

/**
 * Records that the papers were served, in one statement. It only matches
 * while the job is open or already served (to correct the record), and
 * only when the served time is not earlier than the first attempt.
 */
export async function recordService(id: number, input: ServiceRecordInput): Promise<ServiceJob> {
  checkId(id, 'job');
  const before = await mustGetJob(id);
  requireValid(firstProblem(serviceRecordProblems(input, before.firstAttemptAt)));
  const db = await getDb();
  const result = await db.execute(
    `UPDATE service_jobs SET status = 'served', served_at = $2, served_to = $3, served_relationship = $4,
       served_method = $5, served_address = $6, served_description = $7
     WHERE id = $1 AND status IN ('open', 'served')
       AND $2 >= COALESCE((SELECT MIN(attempted_at) FROM service_attempts WHERE job_id = $1), $2)`,
    [
      id,
      input.servedAt,
      input.servedTo,
      input.servedRelationship,
      input.servedMethod,
      input.servedAddress,
      input.servedDescription,
    ],
  );
  if (result.rowsAffected === 0) {
    const job = await mustGetJob(id);
    if (job.status !== 'open' && job.status !== 'served') {
      throw new Error('This job is no longer open, so service was not recorded. Reopen the job first.');
    }
    // An attempt was added in another window since the form opened.
    requireValid(firstProblem(serviceRecordProblems(input, job.firstAttemptAt)));
    throw new Error('Service could not be recorded. Please try again.');
  }
  return mustGetJob(id);
}

async function changeOpenJob(id: number, status: 'not_served' | 'cancelled', notes: string): Promise<ServiceJob> {
  const db = await getDb();
  const result = await db.execute(
    `UPDATE service_jobs SET status = $2, outcome_notes = $3 WHERE id = $1 AND status = 'open'`,
    [id, status, notes],
  );
  if (result.rowsAffected === 0) {
    await mustGetJob(id);
    throw new Error('This job is no longer open, so nothing was changed. The screen has been refreshed.');
  }
  return mustGetJob(id);
}

/** Closes an open job as not served. The notes describe the diligence shown and are required. */
export async function markNotServed(id: number, notes: string): Promise<ServiceJob> {
  checkId(id, 'job');
  requireValid(notServedProblem(notes));
  return changeOpenJob(id, 'not_served', notes);
}

/** Cancels an open job, for example when the client withdraws it. Notes are optional. */
export async function cancelJob(id: number, notes: string): Promise<ServiceJob> {
  checkId(id, 'job');
  requireValid(cancelProblem(notes));
  return changeOpenJob(id, 'cancelled', notes);
}

/** Opens a served, not-served or cancelled job again. Every recorded detail is kept. */
export async function reopenJob(id: number): Promise<ServiceJob> {
  checkId(id, 'job');
  const db = await getDb();
  const result = await db.execute(`UPDATE service_jobs SET status = 'open' WHERE id = $1 AND status <> 'open'`, [id]);
  if (result.rowsAffected === 0) await mustGetJob(id);
  return mustGetJob(id);
}

// ---------------------------------------------------------------- Attempts

/** A job's attempts, oldest first, numbered from 1. */
export async function listAttempts(jobId: number): Promise<ServiceAttempt[]> {
  checkId(jobId, 'job');
  const db = await getDb();
  const rows = await db.select<Omit<ServiceAttempt, 'number'>>(
    `${SELECT_ATTEMPT} WHERE job_id = $1 ORDER BY attempted_at, id`,
    [jobId],
  );
  return rows.map((row, index) => ({
    ...row,
    outcome: ATTEMPT_OUTCOMES.includes(row.outcome) ? row.outcome : 'other',
    number: index + 1,
  }));
}

/** Every attempt on every job of a case, by job id, numbered and ordered as `listAttempts` gives them. One statement for the whole case. */
export async function listAttemptsForCase(caseId: number): Promise<Map<number, ServiceAttempt[]>> {
  checkId(caseId, 'case');
  const db = await getDb();
  const rows = await db.select<Omit<ServiceAttempt, 'number'>>(
    `${SELECT_ATTEMPT} WHERE job_id IN (SELECT id FROM service_jobs WHERE case_id = $1) ORDER BY job_id, attempted_at, id`,
    [caseId],
  );
  const byJob = new Map<number, ServiceAttempt[]>();
  for (const row of rows) {
    const list = byJob.get(row.jobId) ?? [];
    list.push({ ...row, outcome: ATTEMPT_OUTCOMES.includes(row.outcome) ? row.outcome : 'other', number: list.length + 1 });
    byJob.set(row.jobId, list);
  }
  return byJob;
}

/**
 * On a served job, the time of service must stay no earlier than the first
 * attempt. Given the attempt times the job would have after a change, says
 * what is wrong, or null.
 */
function servedOrderProblem(job: ServiceJob, timesAfter: string[]): string | null {
  if (job.status !== 'served' || job.servedAt === null || timesAfter.length === 0) return null;
  const first = timesAfter.reduce((a, b) => (b < a ? b : a));
  if (job.servedAt >= first) return null;
  return `Service is recorded at ${describeDateTime(job.servedAt)}, and this change would leave no attempt at or before that time. The time of service cannot be earlier than the first attempt. Check the attempt times, or correct the service details first.`;
}

async function attemptTimes(jobId: number, except: number | null): Promise<string[]> {
  const attempts = await listAttempts(jobId);
  return attempts.filter((attempt) => attempt.id !== except).map((attempt) => attempt.attemptedAt);
}

async function getAttemptRow(id: number): Promise<Omit<ServiceAttempt, 'number'> | null> {
  const db = await getDb();
  const rows = await db.select<Omit<ServiceAttempt, 'number'>>(`${SELECT_ATTEMPT} WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function addAttempt(jobId: number, input: AttemptInput): Promise<ServiceAttempt> {
  checkId(jobId, 'job');
  requireValid(firstProblem(attemptProblems(input)));
  const job = await mustGetJob(jobId);
  requireValid(servedOrderProblem(job, [...(await attemptTimes(jobId, null)), input.attemptedAt]));
  const db = await getDb();
  let result;
  try {
    result = await db.execute(
      'INSERT INTO service_attempts (job_id, attempted_at, address, outcome, notes) VALUES ($1, $2, $3, $4, $5)',
      [jobId, input.attemptedAt, input.address, input.outcome, input.notes],
    );
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new ServiceJobMissingError();
    throw error;
  }
  const saved = (await listAttempts(jobId)).find((attempt) => attempt.id === result.lastInsertId);
  if (!saved) throw new Error('The attempt was saved but could not be read back. Reload the job to see it.');
  return saved;
}

export async function updateAttempt(id: number, input: AttemptInput): Promise<ServiceAttempt> {
  checkId(id, 'attempt');
  requireValid(firstProblem(attemptProblems(input)));
  const existing = await getAttemptRow(id);
  if (!existing) throw new ServiceAttemptMissingError();
  const job = await mustGetJob(existing.jobId);
  requireValid(servedOrderProblem(job, [...(await attemptTimes(job.id, id)), input.attemptedAt]));
  const db = await getDb();
  const result = await db.execute(
    'UPDATE service_attempts SET attempted_at = $1, address = $2, outcome = $3, notes = $4 WHERE id = $5',
    [input.attemptedAt, input.address, input.outcome, input.notes, id],
  );
  if (result.rowsAffected === 0) throw new ServiceAttemptMissingError();
  const saved = (await listAttempts(job.id)).find((attempt) => attempt.id === id);
  if (!saved) throw new ServiceAttemptMissingError();
  return saved;
}

export async function deleteAttempt(id: number): Promise<void> {
  checkId(id, 'attempt');
  const existing = await getAttemptRow(id);
  if (!existing) return; // Already gone.
  const job = await getJob(existing.jobId);
  if (job) requireValid(servedOrderProblem(job, await attemptTimes(job.id, id)));
  const db = await getDb();
  await db.execute('DELETE FROM service_attempts WHERE id = $1', [id]);
}

// ---------------------------------------------------------------- Calendar

/**
 * The service feature's dates between `from` and `to`, both included, on
 * cases that are not closed: open jobs' serve-by dates, and the court dates
 * of jobs that were not cancelled (the hearing goes ahead whether or not the
 * papers were served). A court date is over once it is past, never overdue,
 * so with `openOnlyBefore` the court dates before that day are left out.
 */
export async function serviceCalendarEvents(from: string, to: string, options: { openOnlyBefore?: string } = {}): Promise<CalendarEvent[]> {
  if (!isIsoDate(from) || !isIsoDate(to)) throw new Error('The calendar asked for dates that are not real dates.');
  const [deadlines, courtDates] = await Promise.all([serveByDates(from, to), serviceCourtDates(options.openOnlyBefore && options.openOnlyBefore > from ? options.openOnlyBefore : from, to)]);
  return [...deadlines, ...courtDates];
}

/** Court dates of jobs not cancelled, on cases not closed, between `from` and `to`, both included. */
async function serviceCourtDates(from: string, to: string): Promise<CalendarEvent[]> {
  if (from > to) return [];
  const db = await getDb();
  const rows = await db.select<{ id: number; caseId: number; recipientName: string; caseTitle: string; courtDate: string }>(
    `SELECT j.id, j.case_id AS caseId, j.recipient_name AS recipientName, c.title AS caseTitle, j.court_date AS courtDate
     FROM service_jobs j JOIN cases c ON c.id = j.case_id
     WHERE j.court_date IS NOT NULL AND j.court_date >= $1 AND j.court_date <= $2 AND j.status <> 'cancelled' AND c.status <> 'closed'
     ORDER BY j.court_date, j.id`,
    [from, to],
  );
  return rows.map((row) => ({
    id: `service-court-${row.id}`,
    date: row.courtDate,
    title: `Court date: ${row.recipientName} (${row.caseTitle})`,
    kind: 'court_date' as const,
    caseId: row.caseId,
    link: `/service/${row.id}`,
  }));
}

async function serveByDates(from: string, to: string): Promise<CalendarEvent[]> {
  const db = await getDb();
  const rows = await db.select<{ id: number; caseId: number; recipientName: string; caseTitle: string; deadline: string }>(
    `SELECT j.id, j.case_id AS caseId, j.recipient_name AS recipientName, c.title AS caseTitle, j.deadline
     FROM service_jobs j JOIN cases c ON c.id = j.case_id
     WHERE j.status = 'open' AND c.status <> 'closed' AND j.deadline IS NOT NULL AND j.deadline >= $1 AND j.deadline <= $2
     ORDER BY j.deadline, j.id`,
    [from, to],
  );
  return rows.map((row) => ({
    id: `service-${row.id}`,
    date: row.deadline,
    title: `Serve-by date: ${row.recipientName} (${row.caseTitle})`,
    kind: 'deadline' as const,
    caseId: row.caseId,
    link: `/service/${row.id}`,
    done: false,
  }));
}
