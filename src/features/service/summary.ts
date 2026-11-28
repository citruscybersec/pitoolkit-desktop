// The proof of service summary: every recorded fact a proof or affidavit of
// service needs, labelled, in plain text. It is a summary of the record,
// not a legal form. It adds no legal wording and makes no claim about any
// court's rules. Facts that are missing are listed by name, never left blank.
//
// Values are printed exactly as the PI typed them. The only change is
// layout: the second and later lines of a multi-line value are indented
// under their label.

import type { CaseRecord } from '../../shared/cases';
import type { ServiceAttempt, ServiceJob } from './repo';
import {
  ATTEMPT_OUTCOME_LABELS,
  SERVICE_METHOD_LABELS,
  SERVICE_STATUS_LABELS,
  describeDate,
  describeDateTime,
} from './rules';

export interface SummaryInput {
  job: ServiceJob;
  attempts: readonly ServiceAttempt[];
  caseRecord: Pick<
    CaseRecord,
    'title' | 'jurisCourt' | 'jurisCounty' | 'jurisState' | 'courtCaseNumber' | 'jurisdiction'
  >;
  /** From settings; null or blank when not set. */
  investigatorName: string | null;
  licenseNumber: string | null;
  /**
   * Whether each attempt's notes are printed. They can hold private remarks,
   * so the PI can leave them out; the attempts themselves always stay.
   * Defaults to true.
   */
  includeAttemptNotes?: boolean;
}

/**
 * Where a missing fact is filled in: the case's details (Overview, "Edit"),
 * the job's details ("Edit job"), the service record ("Record service" or
 * "Edit service details"), the outcome of a job that was not served, one
 * attempt ("Edit" on that attempt), or Settings.
 */
export type GapPlace = 'case' | 'job' | 'service' | 'outcome' | 'attempt' | 'settings';

export interface SummaryGap {
  /** The same words as in `missing`. */
  name: string;
  place: GapPlace;
  /** For `attempt`: which attempt. */
  attemptNumber?: number;
}

export interface ProofSummary {
  /** The whole summary as plain text, ready to copy. */
  text: string;
  /** The facts that are missing, in plain words. Empty when the record is complete. */
  missing: string[];
  /** The same facts, in the same order, with where each is filled in. */
  gaps: SummaryGap[];
}

export const NOT_RECORDED = 'NOT RECORDED';

const isBlank = (value: string | null | undefined) => value === null || value === undefined || value.trim() === '';

/** `Label: value`, with any further lines of the value indented beneath. */
function line(label: string, value: string): string {
  const indent = ' '.repeat(label.length + 2);
  const [first, ...rest] = value.split(/\r\n|\r|\n/);
  return [`${label}: ${first}`, ...rest.map((more) => `${indent}${more}`)].join('\n');
}

export function buildProofSummary(input: SummaryInput): ProofSummary {
  const { job, attempts, caseRecord } = input;
  const includeNotes = input.includeAttemptNotes ?? true;
  const gaps: SummaryGap[] = [];
  const sections: string[] = [];
  const lack = (name: string, place: GapPlace, attemptNumber?: number) =>
    gaps.push(attemptNumber === undefined ? { name, place } : { name, place, attemptNumber });

  /** The value as typed, or NOT RECORDED (and noted as missing) when it is blank. */
  const fact = (label: string, value: string | null, place: GapPlace, missingName: string = label, needed = true): string => {
    if (!isBlank(value)) return line(label, value as string);
    if (needed) lack(missingName, place);
    return line(label, NOT_RECORDED);
  };

  // Case
  const caseLines = [
    fact('Case', caseRecord.title, 'case', 'Case title'),
    fact('Court', caseRecord.jurisCourt, 'case'),
    fact('County', caseRecord.jurisCounty, 'case'),
    fact('State', caseRecord.jurisState, 'case'),
    fact('Court case number', caseRecord.courtCaseNumber, 'case'),
  ];
  const structured = [caseRecord.jurisCourt, caseRecord.jurisCounty, caseRecord.jurisState].some((v) => !isBlank(v));
  if (!structured && !isBlank(caseRecord.jurisdiction)) {
    caseLines.push(line('Jurisdiction (as first entered on the case)', caseRecord.jurisdiction));
  }
  sections.push(['CASE', ...caseLines].join('\n'));

  // Documents
  sections.push(['DOCUMENTS TO BE SERVED', isBlank(job.documents) ? NOT_RECORDED : job.documents].join('\n'));
  if (isBlank(job.documents)) lack('The documents served', 'job');

  // Recipient
  sections.push(
    [
      'RECIPIENT',
      fact('Name', job.recipientName, 'job', 'Recipient’s name'),
      fact('Address given for service', job.serviceAddress, 'job', 'Address given for service', false),
    ].join('\n'),
  );

  // Service
  const service: string[] = ['SERVICE', line('Status', SERVICE_STATUS_LABELS[job.status])];
  if (job.status === 'served') {
    const method = job.servedMethod;
    // Who was handed the papers matters for personal, substituted and other
    // service. For posting and mail no person may have been served.
    const personServed = method !== 'posting' && method !== 'mail';
    service.push(
      fact(
        'Date and time served',
        job.servedAt === null ? null : describeDateTime(job.servedAt),
        'service',
        'Date and time of service',
      ),
      fact('Method', method === '' ? null : SERVICE_METHOD_LABELS[method], 'service', 'Method of service'),
      fact('Address where served', job.servedAddress, 'service', 'Address where the papers were served'),
      fact('Person served', job.servedTo, 'service', 'Name of the person served', personServed),
      fact(
        'Relationship to recipient',
        job.servedRelationship,
        'service',
        'Relationship of the person served to the recipient',
        method === 'substituted',
      ),
      fact('Description of person served', job.servedDescription, 'service', 'Description of the person served', personServed),
    );
    if (job.deadline !== null && job.servedAt !== null && job.servedAt.slice(0, 10) > job.deadline) {
      service.push(line('Serve-by date', `${describeDate(job.deadline)} (service was after this date)`));
    }
  } else {
    if (job.status === 'open') lack('Service has not been recorded', 'service');
    if (job.status === 'not_served') {
      service.push(fact('Efforts made (diligence)', job.outcomeNotes, 'outcome', 'Notes on the efforts made to serve'));
    } else if (job.status === 'cancelled' && !isBlank(job.outcomeNotes)) {
      service.push(line('Notes', job.outcomeNotes));
    }
  }
  sections.push(service.join('\n'));

  // Attempts
  const attemptLines: string[] = [`ATTEMPTS (${attempts.length})`];
  if (attempts.length === 0) attemptLines.push('No attempts were recorded.');
  for (const attempt of attempts) {
    const parts = [`${attempt.number}. ${describeDateTime(attempt.attemptedAt)}`];
    const body = [
      isBlank(attempt.address)
        ? line('Address', NOT_RECORDED)
        : line('Address', attempt.address),
      line('Outcome', ATTEMPT_OUTCOME_LABELS[attempt.outcome]),
    ];
    if (includeNotes && !isBlank(attempt.notes)) body.push(line('Notes', attempt.notes));
    if (isBlank(attempt.address)) lack(`Address of attempt ${attempt.number}`, 'attempt', attempt.number);
    parts.push(...body.map((text) => text.replace(/^/gm, '   ')));
    attemptLines.push(parts.join('\n'));
  }
  sections.push(attemptLines.join('\n'));

  // Server
  sections.push(
    [
      'SERVER',
      fact('Name', input.investigatorName, 'settings', 'Server’s name (set it in Settings)'),
      fact('License number', input.licenseNumber, 'settings', 'Server’s license number (set it in Settings)'),
    ].join('\n'),
  );

  const missing = gaps.map((gap) => gap.name);
  const header = ['PROOF OF SERVICE SUMMARY', 'Facts as recorded in PIToolkit. Check each one before signing anything.'];
  if (missing.length > 0) {
    header.push('', `MISSING FROM THE RECORD (${missing.length})`, ...missing.map((name) => `- ${name}`));
  }

  return { text: [header.join('\n'), ...sections].join('\n\n'), missing, gaps };
}
