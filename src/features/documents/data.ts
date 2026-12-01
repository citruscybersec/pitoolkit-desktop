// The values for each document, gathered through the other features' repos.
//
// Each `prepare…` function returns the template's data (its keys are the
// template's tags, all documented in docs/TEMPLATES.md), the file name to
// save under, and the facts that are missing from the record. Missing facts
// never stop a document being made; the screen lists them first.
//
// Values the PI typed appear as typed (trimmed at the ends). Dates and money
// are written out for reading. Nothing here adds wording that claims more
// than the record holds.

import { formatMinutes, formatMoney, todayIso } from '../../lib/format';
import {
  BUSINESS_ADDRESS,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  BUSINESS_PHONE,
  INVESTIGATOR_NAME,
  LICENSE_NUMBER,
  getSetting,
} from '../../lib/settings';
import { CASE_STATUS_LABELS, CASE_TYPE_LABELS, getCase, servicesText, type CaseRecord } from '../../shared/cases';
import { getContact } from '../../shared/contacts';
import { getInvoiceDetail, getInvoiceDetailsForCase, INVOICE_STATUS_LABELS } from '../billing/repo';
import { EVIDENCE_KIND_LABELS, listEvidence, listLinkedFilesForCase, type EvidenceSummary } from '../evidence/repo';
import { getJob, listAttempts, listAttemptsForCase, listJobsForCase, type ServiceAttempt, type ServiceJob } from '../service/repo';
import { ATTEMPT_OUTCOME_LABELS, SERVICE_METHOD_LABELS } from '../service/rules';
import { BUSINESS_SETTINGS_PATH, caseDetailsPath } from '../service/checklist';
import { buildProofSummary } from '../service/summary';
import { sessionMinutes, totalSessionMinutes } from '../surveillance/logic';
import { listEntries, listEntriesForCase, listSessions, type SessionEntry, type SurveillanceSession } from '../surveillance/repo';
import type { TemplateData, TemplateRow } from './engine';
import {
  dateTimeParts,
  fileNamePart,
  joinParts,
  linesOf,
  longDate,
  longDateTime,
  shortDate,
  text,
  weekdayDate,
} from './formatting';
import type { TemplateId } from './templateFiles';

/** A fact the document needs that the record does not have, and where to add it. */
export interface MissingFact {
  text: string;
  /** The route where it can be fixed, and the link's words. */
  link: { to: string; label: string } | null;
  /** Also listed by the proof of service summary on the job screen, which can leave it out here. */
  fromSummary?: boolean;
}

export interface PreparedDocument {
  template: TemplateId;
  caseId: number;
  /** The case folder the document is saved into. */
  folderPath: string;
  /** The name to save under (made unique by the save if taken). */
  fileName: string;
  data: TemplateData;
  missing: MissingFact[];
  /** Things worth knowing that are not missing facts, such as a total that differs from the items. */
  notices: string[];
}

// The exact places to fill facts in: the business details in Settings, and
// the case's Overview with its Edit dialog open. The job screen's checklist
// links to the same places.
const SETTINGS_LINK = { to: BUSINESS_SETTINGS_PATH, label: 'Open Settings' };
const caseLink = (caseId: number) => ({ to: caseDetailsPath(caseId), label: 'Edit the case' });

// ---------------------------------------------------------------------------
// Reads shared while in flight
//
// A case's Documents tab checks every document it offers at once (the report,
// the surveillance log, one card per invoice), and each check reads the
// business details, the case and its client. Identical reads that are under
// way at the same moment are sent once and shared; once one finishes, the
// next read asks the database again, so a document always holds the record
// as it is when it is made.

const inFlight = new Map<string, Promise<unknown>>();

function shared<T>(key: string, read: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const started = read().finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

const sharedCase = (id: number) => shared(`case ${id}`, () => getCase(id));
const sharedContact = (id: number) => shared(`contact ${id}`, () => getContact(id));

// ---------------------------------------------------------------------------
// Business details, on every document

export interface BusinessDetails {
  businessName: string;
  investigatorName: string;
  licenseNumber: string;
  address: string;
  phone: string;
  email: string;
}

export function loadBusinessDetails(): Promise<BusinessDetails> {
  return shared('business details', readBusinessDetails);
}

async function readBusinessDetails(): Promise<BusinessDetails> {
  const [businessName, investigatorName, licenseNumber, address, phone, email] = await Promise.all(
    ([BUSINESS_NAME, INVESTIGATOR_NAME, LICENSE_NUMBER, BUSINESS_ADDRESS, BUSINESS_PHONE, BUSINESS_EMAIL] as const).map((key) => getSetting(key)),
  );
  return {
    businessName: text(businessName),
    investigatorName: text(investigatorName),
    licenseNumber: text(licenseNumber),
    address: text(address),
    phone: text(phone),
    email: text(email),
  };
}

/** `Jane Smith, License no. PI-1234`, or whichever part is set. */
export function investigatorLine(business: BusinessDetails): string {
  return joinParts([business.investigatorName, business.licenseNumber && `License no. ${business.licenseNumber}`], ', ');
}

/** The tags for the business details at the top of each document. */
export function businessTags(business: BusinessDetails): TemplateRow {
  // With no business name, the investigator's own name heads the page, and is not repeated below it.
  const heading = business.businessName || business.investigatorName;
  const investigator = business.businessName
    ? investigatorLine(business)
    : business.licenseNumber && `License no. ${business.licenseNumber}`;
  const details = [investigator, ...linesOf(business.address), joinParts([business.phone, business.email], '  ·  ')]
    .filter((line) => line !== '')
    .join('\n');
  return {
    business_name: heading,
    business_details: details,
    investigator_name: business.investigatorName,
    license_number: business.licenseNumber,
    business_address: business.address,
    business_phone: business.phone,
    business_email: business.email,
  };
}

/** What a document needs from Settings and does not have. */
export function businessMissing(business: BusinessDetails, needs: { license: boolean }): MissingFact[] {
  const out: MissingFact[] = [];
  if (business.businessName === '' && business.investigatorName === '') {
    out.push({ text: 'Your business name and your own name are not set, so the top of the document is blank.', link: SETTINGS_LINK });
  } else if (business.investigatorName === '') {
    out.push({ text: 'The investigator’s name is not set.', link: SETTINGS_LINK });
  }
  if (needs.license && business.licenseNumber === '') {
    out.push({ text: 'The investigator’s license number is not set.', link: SETTINGS_LINK });
  }
  if (business.address === '') out.push({ text: 'Your business address is not set.', link: SETTINGS_LINK });
  if (business.phone === '' && business.email === '') {
    out.push({ text: 'Neither your business phone number nor your email address is set.', link: SETTINGS_LINK });
  }
  return out;
}

/** The client's name: the linked contact, or the client typed on cases from test build 0.1.0. */
async function clientName(record: CaseRecord): Promise<string> {
  if (record.clientContactId !== null) {
    const contact = await sharedContact(record.clientContactId).catch(() => null);
    if (contact) return text(contact.name);
  }
  return text(record.client);
}

/** The court fields of a case, with the free-text jurisdiction of older cases only when none of them is set. */
function courtTags(record: CaseRecord): TemplateRow {
  const court = text(record.jurisCourt);
  const county = text(record.jurisCounty);
  const state = text(record.jurisState);
  return {
    court,
    county,
    state,
    court_case_number: text(record.courtCaseNumber),
    jurisdiction: court === '' && county === '' && state === '' ? text(record.jurisdiction) : '',
  };
}

// ---------------------------------------------------------------------------
// Invoice

/** The invoice document for one invoice. For an invoice that is not a draft, the total is the one stored when it was sent. */
export async function prepareInvoice(invoiceId: number, options: { caseId?: number } = {}): Promise<PreparedDocument> {
  // A case's Documents tab checks all its invoices at once: given the case,
  // they share one read of every invoice on it instead of one read each.
  const ofCase =
    options.caseId !== undefined
      ? (await shared(`invoices of case ${options.caseId}`, () => getInvoiceDetailsForCase(options.caseId!))).get(invoiceId)
      : undefined;
  const detail = ofCase ?? (await getInvoiceDetail(invoiceId));
  if (!detail) throw new Error('This invoice no longer exists. It may have been deleted.');
  const { invoice } = detail;
  const record = await sharedCase(invoice.caseId);
  if (!record) throw new Error('The case for this invoice no longer exists.');
  const [business, contact] = await Promise.all([
    loadBusinessDetails(),
    invoice.billToContactId !== null ? sharedContact(invoice.billToContactId).catch(() => null) : Promise.resolve(null),
  ]);

  // The same items, in the same order, as the invoice screen lists them.
  const lines: TemplateRow[] = [
    ...detail.time.map((entry) => ({
      date: shortDate(entry.workDate),
      description: text(entry.description),
      quantity: formatMinutes(entry.minutes),
      rate: `${formatMoney(entry.rateCents)}/hr`,
      amount: formatMoney(entry.amountCents),
    })),
    ...detail.expenses.map((expense) => ({
      date: shortDate(expense.expenseDate),
      description: text(expense.description),
      quantity: '',
      rate: '',
      amount: formatMoney(expense.amountCents),
    })),
    ...detail.serviceFees.flatMap((fee) => [
      // A job with no flat fee of its own but with extra fees has no "$0.00" line: its extra fees say which job they are for.
      ...(fee.feeCents === 0 && fee.extraFees.length > 0
        ? []
        : [
            {
              date: '',
              description: `Service of papers on ${text(fee.recipientName)}`,
              quantity: '',
              rate: 'Flat fee',
              amount: formatMoney(fee.feeCents),
            },
          ]),
      // Each extra fee is its own line, under the job's fee.
      ...fee.extraFees.map((extra) => ({
        date: '',
        description: `${text(extra.name)} (service on ${text(fee.recipientName)})`,
        quantity: '',
        rate: 'Extra fee',
        amount: formatMoney(extra.amountCents),
      })),
    ]),
    ...detail.lines.map((line) => ({
      date: '',
      description: text(line.description),
      quantity: '',
      rate: '',
      amount: formatMoney(line.amountCents),
    })),
  ];

  const draft = invoice.status === 'draft';
  const differs = !draft && detail.itemsTotalCents !== invoice.totalCents;
  const totalNote = differs
    ? `The lines listed add up to ${formatMoney(detail.itemsTotalCents)}. The total is ${formatMoney(invoice.totalCents)}, as recorded when this invoice was sent.`
    : '';

  const billToName = text(invoice.billToName);
  const billToAddress = text(contact?.address);
  const data: TemplateData = {
    ...businessTags(business),
    invoice_number: text(invoice.number),
    issue_date: longDate(invoice.issueDate),
    due_date: longDate(invoice.dueDate),
    status: INVOICE_STATUS_LABELS[invoice.status],
    is_void: invoice.status === 'void',
    is_paid: invoice.status === 'paid',
    paid_date: invoice.status === 'paid' ? longDate(invoice.paidAt) : '',
    bill_to_name: billToName,
    bill_to_address: billToAddress,
    case_title: text(record.title),
    client_reference: text(record.clientReference),
    lines,
    total: formatMoney(invoice.totalCents),
    total_note: totalNote,
    notes: text(invoice.notes),
  };

  const invoiceLink = { to: `/billing/invoices/${invoice.id}`, label: 'Open the invoice' };
  const missing: MissingFact[] = [...businessMissing(business, { license: false })];
  if (billToName === '') missing.push({ text: 'The invoice does not say who it is for (Bill to).', link: invoiceLink });
  if (billToAddress === '') {
    missing.push(
      contact
        ? { text: `${text(contact.name) || 'The bill-to contact'} has no address, so none is shown under Bill to.`, link: { to: `/contacts/${contact.id}`, label: 'Open the contact' } }
        : { text: 'No bill-to contact is chosen, so no address is shown under Bill to.', link: invoiceLink },
    );
  }
  if (lines.length === 0) missing.push({ text: 'The invoice has nothing on it.', link: invoiceLink });

  const notices: string[] = [];
  if (draft) notices.push('This invoice is a draft. Its total can still change until it is marked as sent.');
  if (differs) notices.push(totalNote);

  return {
    template: 'invoice',
    caseId: record.id,
    folderPath: record.folderPath,
    fileName: `Invoice ${fileNamePart(invoice.number, String(invoice.id))}.docx`,
    data,
    missing,
    notices,
  };
}

// ---------------------------------------------------------------------------
// Proof of service

const SERVICE_STATUS_TEXT: Record<ServiceJob['status'], string> = {
  served: 'Served',
  open: 'Not yet served',
  not_served: 'Not served',
  cancelled: 'Cancelled',
};

function attemptRow(attempt: ServiceAttempt, includeNotes: boolean): TemplateRow {
  const { date, time } = dateTimeParts(attempt.attemptedAt);
  return {
    number: String(attempt.number),
    // The short form fits the table's narrow date column on one line.
    date: time ? shortDate(attempt.attemptedAt.slice(0, 10)) : date,
    time,
    address: text(attempt.address),
    outcome: ATTEMPT_OUTCOME_LABELS[attempt.outcome],
    notes: includeNotes ? text(attempt.notes) : '',
  };
}

export interface ProofOfServiceOptions {
  /**
   * Whether each attempt's notes go into the document. They can hold private
   * remarks, and the document goes to court, so the PI chooses each time.
   * The attempts themselves (date, time, address, outcome) always stay.
   */
  includeNotes: boolean;
}

/**
 * The proof of service for one job. A job that was not served (still open,
 * not served or cancelled) gives a record of attempts instead, titled so.
 */
export async function prepareProofOfService(
  jobId: number,
  options: ProofOfServiceOptions = { includeNotes: true },
): Promise<PreparedDocument> {
  const job = await getJob(jobId);
  if (!job) throw new Error('This service job no longer exists. It may have been deleted.');
  const record = await getCase(job.caseId);
  if (!record) throw new Error('The case for this service job no longer exists.');
  const [attempts, business, client] = await Promise.all([listAttempts(job.id), loadBusinessDetails(), clientName(record)]);

  const served = job.status === 'served';
  const title = served ? 'Proof of service' : 'Record of service attempts';
  const { date: servedDate, time: servedTime } = dateTimeParts(job.servedAt);

  const data: TemplateData = {
    ...businessTags(business),
    document_title: title,
    case_title: text(record.title),
    ...courtTags(record),
    client_name: client,
    documents: text(job.documents),
    recipient_name: text(job.recipientName),
    service_address: text(job.serviceAddress),
    court_date: longDate(job.courtDate),
    served,
    status: SERVICE_STATUS_TEXT[job.status],
    served_date: served ? servedDate : '',
    served_time: served ? servedTime : '',
    service_method: served && job.servedMethod !== '' ? SERVICE_METHOD_LABELS[job.servedMethod] : '',
    served_address: served ? text(job.servedAddress) : '',
    person_served: served ? text(job.servedTo) : '',
    relationship: served ? text(job.servedRelationship) : '',
    person_description: served ? text(job.servedDescription) : '',
    outcome_notes: served ? '' : text(job.outcomeNotes),
    attempts: attempts.map((attempt) => attemptRow(attempt, options.includeNotes)),
    include_notes: options.includeNotes,
    has_attempts: attempts.length > 0,
    attempt_count: String(attempts.length),
    server_name: business.investigatorName,
    server_license_number: business.licenseNumber,
  };

  // The job screen's proof of service summary already lists what the record lacks; use the same list.
  const summary = buildProofSummary({
    job,
    attempts,
    caseRecord: record,
    investigatorName: business.investigatorName,
    licenseNumber: business.licenseNumber,
  });
  const jobLink = { to: `/service/${job.id}`, label: 'Open the job' };
  const missing: MissingFact[] = summary.gaps
    .filter((gap) => gap.place !== 'settings') // reported below, with the other Settings facts
    .map((gap) => ({
      text: /recorded$/.test(gap.name) ? `${gap.name}.` : `${gap.name}: not recorded.`,
      link: gap.place === 'case' ? caseLink(record.id) : jobLink,
      fromSummary: true,
    }));
  missing.unshift(...businessMissing(business, { license: true }));

  const notices: string[] = [];
  if (!served) {
    notices.push(
      job.status === 'open'
        ? 'Service has not been recorded on this job, so the document is a record of the attempts made so far, not a proof of service.'
        : `This job is marked as ${SERVICE_STATUS_TEXT[job.status].toLowerCase()}, so the document is a record of the attempts made, not a proof of service.`,
    );
  }

  return {
    template: 'proof-of-service',
    caseId: record.id,
    folderPath: record.folderPath,
    fileName: `${title} - ${fileNamePart(job.recipientName, 'recipient')}.docx`,
    data,
    missing,
    notices,
  };
}

// ---------------------------------------------------------------------------
// Investigation report

export const REPORT_SECTIONS = ['summary', 'surveillance', 'evidence', 'service', 'findings', 'conclusion'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export const REPORT_SECTION_LABELS: Record<ReportSection, string> = {
  summary: 'Case summary',
  surveillance: 'Surveillance sessions and logs',
  evidence: 'Evidence',
  service: 'Service of papers',
  findings: 'Findings (blank, for you to write in Word)',
  conclusion: 'Conclusion (blank, for you to write in Word)',
};

export type ReportSections = Record<ReportSection, boolean>;

export const ALL_REPORT_SECTIONS: ReportSections = {
  summary: true,
  surveillance: true,
  evidence: true,
  service: true,
  findings: true,
  conclusion: true,
};

/** A session's start or end: the time alone on the session's own date, otherwise with its date too. */
function sessionMoment(value: string | null, sessionDate: string): string {
  if (!value) return '';
  const { time } = dateTimeParts(value);
  if (!time) return value;
  const date = value.slice(0, 10);
  return date === sessionDate ? time : `${time} on ${weekdayDate(date)}`;
}

function entryRow(entry: SessionEntry, sessionDate: string): TemplateRow {
  const date = entry.occurredAt.slice(0, 10);
  const { time } = dateTimeParts(entry.occurredAt);
  return {
    time: !time ? entry.occurredAt : date === sessionDate ? time : `${time}\n${shortDate(date)}`,
    observation: text(entry.observation),
    location: text(entry.location),
  };
}

/** One session with its log, as the investigation report and the surveillance log show it. */
function sessionRow(session: SurveillanceSession, number: number, entries: SessionEntry[]): TemplateRow {
  return {
    number: String(number),
    date: weekdayDate(session.sessionDate),
    subject: text(session.subject),
    location: text(session.location),
    investigator: text(session.investigator),
    conditions: text(session.conditions),
    started: sessionMoment(session.startedAt, session.sessionDate),
    ended: sessionMoment(session.endedAt, session.sessionDate),
    entries: entries.map((entry) => entryRow(entry, session.sessionDate)),
    has_entries: entries.length > 0,
    summary: text(session.summary),
  };
}

/** Sessions oldest first: by date, then start time (untimed first), then the order they were added. */
function chronological(sessions: SurveillanceSession[]): SurveillanceSession[] {
  return [...sessions].sort(
    (a, b) =>
      a.sessionDate.localeCompare(b.sessionDate) || (a.startedAt ?? '').localeCompare(b.startedAt ?? '') || a.id - b.id,
  );
}

/** Evidence oldest collected first; items with no collected time last, in the order they were added. */
function evidenceOrder(items: EvidenceSummary[]): EvidenceSummary[] {
  return [...items].sort((a, b) => {
    if (a.collectedAt && b.collectedAt) return a.collectedAt.localeCompare(b.collectedAt) || a.id - b.id;
    if (a.collectedAt) return -1;
    if (b.collectedAt) return 1;
    return a.id - b.id;
  });
}

function serviceResult(job: ServiceJob, attempts: ServiceAttempt[]): string {
  if (job.status === 'served') {
    const when = longDateTime(job.servedAt);
    const method = job.servedMethod !== '' ? SERVICE_METHOD_LABELS[job.servedMethod].toLowerCase() : '';
    return `${joinParts([when && `Served ${when}`, method && `by ${method}`], ', ') || 'Served'}.`;
  }
  const count = attempts.length === 0 ? 'No attempts recorded' : `${attempts.length} ${attempts.length === 1 ? 'attempt' : 'attempts'}`;
  const last = attempts.length > 0 ? `, the last on ${longDateTime(attempts[attempts.length - 1].attemptedAt)}` : '';
  return `${count}${last}.`;
}

/** The investigation report for a case, with the chosen sections. */
export async function prepareInvestigationReport(caseId: number, sections: ReportSections = ALL_REPORT_SECTIONS): Promise<PreparedDocument> {
  const record = await sharedCase(caseId);
  if (!record) throw new Error('This case no longer exists.');
  const [business, client] = await Promise.all([loadBusinessDetails(), clientName(record)]);

  // Sessions are read whenever evidence is included too, so evidence can name the session it came from.
  const sessions = sections.surveillance || sections.evidence ? chronological(await listSessions(caseId)) : [];
  const sessionNumbers = new Map(sessions.map((session, index) => [session.id, index + 1]));

  let sessionRows: TemplateRow[] = [];
  if (sections.surveillance) {
    // One read for every session's entries, however many sessions there are.
    const entries = await listEntriesForCase(caseId);
    sessionRows = sessions.map((session, index) => sessionRow(session, index + 1, entries.get(session.id) ?? []));
  }

  let evidenceRows: TemplateRow[] = [];
  if (sections.evidence) {
    const [listed, filesByItem] = await Promise.all([listEvidence(caseId), listLinkedFilesForCase(caseId)]);
    const items = evidenceOrder(listed);
    evidenceRows = items.map((item, index) => {
        const files = filesByItem.get(item.id) ?? [];
        const sessionNumber = item.surveillanceSessionId !== null ? sessionNumbers.get(item.surveillanceSessionId) : undefined;
        const session = sessions.find((s) => s.id === item.surveillanceSessionId);
        return {
          number: String(index + 1),
          title: text(item.title),
          kind: EVIDENCE_KIND_LABELS[item.kind] ?? 'Other',
          collected: longDateTime(item.collectedAt),
          location: text(item.location),
          source: text(item.source),
          description: text(item.description),
          // The site notes belong to a site survey. An item changed to another
          // kind keeps them in the record (so changing back loses nothing), but
          // its screen hides them, so the report must too.
          site_lighting: item.kind === 'site_survey' ? text(item.siteLighting) : '',
          site_traffic: item.kind === 'site_survey' ? text(item.siteTraffic) : '',
          site_measurements: item.kind === 'site_survey' ? text(item.siteMeasurements) : '',
          session: session && sessionNumber ? `Session ${sessionNumber}, ${longDate(session.sessionDate)}` : '',
          files: files.join('\n'),
        };
      });
  }

  let serviceRows: TemplateRow[] = [];
  if (sections.service) {
    const [listed, attemptsByJob] = await Promise.all([listJobsForCase(caseId), listAttemptsForCase(caseId)]);
    const jobs = [...listed].sort((a, b) => a.id - b.id);
    serviceRows = jobs.map((job) => ({
      recipient: text(job.recipientName),
      documents: text(job.documents),
      status: SERVICE_STATUS_TEXT[job.status],
      result: serviceResult(job, attemptsByJob.get(job.id) ?? []),
    }));
  }

  const data: TemplateData = {
    ...businessTags(business),
    case_title: text(record.title),
    client_name: client,
    client_reference: text(record.clientReference),
    case_type: record.caseType === 'not_set' ? '' : CASE_TYPE_LABELS[record.caseType],
    services: servicesText(record.services),
    case_status: CASE_STATUS_LABELS[record.status],
    ...courtTags(record),
    report_date: longDate(todayIso()),
    prepared_by: investigatorLine(business),
    include_summary: sections.summary,
    case_summary: text(record.summary),
    include_surveillance: sections.surveillance,
    sessions: sessionRows,
    include_evidence: sections.evidence,
    evidence: evidenceRows,
    include_service: sections.service,
    service_jobs: serviceRows,
    has_service_jobs: serviceRows.length > 0,
    include_findings: sections.findings,
    include_conclusion: sections.conclusion,
  };

  const missing: MissingFact[] = businessMissing(business, { license: true });
  if (sections.summary && text(record.summary) === '') {
    missing.push({ text: 'The case has no summary, so the Summary section is blank.', link: caseLink(record.id) });
  }

  return {
    template: 'investigation-report',
    caseId: record.id,
    folderPath: record.folderPath,
    fileName: `Investigation report - ${fileNamePart(record.title, 'case')} - ${todayIso()}.docx`,
    data,
    missing,
    notices: [],
  };
}

// ---------------------------------------------------------------------------
// Surveillance log

/**
 * The surveillance log for one session (`sessionId`) or, with `null`, for
 * every session of the case. Sessions are numbered as in the investigation
 * report, oldest first, so "Session 2" is the same session in both.
 */
export async function prepareSurveillanceLog(caseId: number, sessionId: number | null): Promise<PreparedDocument> {
  const record = await sharedCase(caseId);
  if (!record) throw new Error('This case no longer exists.');
  const [business, client, all] = await Promise.all([loadBusinessDetails(), clientName(record), listSessions(caseId)]);
  const numbered = chronological(all).map((session, index) => ({ session, number: index + 1 }));
  const chosen = sessionId === null ? numbered : numbered.filter(({ session }) => session.id === sessionId);
  if (sessionId !== null && chosen.length === 0) {
    throw new Error('This surveillance session no longer exists. It may have been deleted.');
  }

  // One session: its own entries. Every session: one read for the whole case.
  const byCase = sessionId === null ? await listEntriesForCase(caseId) : null;
  const logs = await Promise.all(
    chosen.map(async (item) => ({ ...item, entries: byCase ? (byCase.get(item.session.id) ?? []) : await listEntries(item.session.id) })),
  );
  const rows: TemplateRow[] = logs.map(({ session, number, entries }) => {
    const minutes = sessionMinutes(session);
    return { ...sessionRow(session, number, entries), length: minutes === null ? '' : formatMinutes(minutes) };
  });

  const total = totalSessionMinutes(chosen.map(({ session }) => session));
  let totalLength = '';
  if (sessionId === null && total.counted > 0) {
    const left =
      total.uncounted === 0
        ? ''
        : ` (not counting ${total.uncounted === 1 ? '1 session' : `${total.uncounted} sessions`} without both a start and an end time)`;
    totalLength = `${formatMinutes(total.minutes)}${left}`;
  }
  const one = sessionId !== null ? chosen[0] : null;
  const covers = one
    ? `Session ${one.number} of ${numbered.length}: ${longDate(one.session.sessionDate)}`
    : numbered.length === 0
      ? 'None recorded'
      : numbered.length === 1
        ? 'The one session recorded'
        : `All ${numbered.length} sessions, oldest first`;

  const data: TemplateData = {
    ...businessTags(business),
    case_title: text(record.title),
    client_name: client,
    client_reference: text(record.clientReference),
    ...courtTags(record),
    covers,
    total_length: totalLength,
    report_date: longDate(todayIso()),
    prepared_by: investigatorLine(business),
    sessions: rows,
  };

  const missing: MissingFact[] = businessMissing(business, { license: true });
  if (numbered.length === 0) {
    missing.push({
      text: 'The case has no surveillance sessions, so the log says none was recorded.',
      link: { to: `/cases/${record.id}/surveillance`, label: 'Open the Surveillance tab' },
    });
  }
  for (const { session, number, entries } of logs) {
    const name = `Session ${number} (${longDate(session.sessionDate)})`;
    const link = { to: `/surveillance/${session.id}`, label: 'Open the session' };
    if (session.startedAt === null && session.endedAt === null) {
      missing.push({ text: `${name} has no start or end time, so they and its length are blank.`, link });
    } else if (session.startedAt === null) {
      missing.push({ text: `${name} has no start time, so it and the session’s length are blank.`, link });
    } else if (session.endedAt === null) {
      missing.push({ text: `${name} has no end time, so it and the session’s length are blank.`, link });
    } else if (sessionMinutes(session) === null) {
      missing.push({ text: `${name} ends before it starts, so its length is blank. Check its times.`, link });
    }
    if (text(session.subject) === '') missing.push({ text: `${name}: the subject is not recorded.`, link });
    if (text(session.location) === '') missing.push({ text: `${name}: the location is not recorded.`, link });
    if (entries.length === 0) missing.push({ text: `${name} has no log entries.`, link });
  }

  const titlePart = fileNamePart(record.title, 'case');
  return {
    template: 'surveillance-log',
    caseId: record.id,
    folderPath: record.folderPath,
    fileName: one
      ? `Surveillance log - ${titlePart} - ${one.session.sessionDate}.docx`
      : `Surveillance log - ${titlePart} - all sessions.docx`,
    data,
    missing,
    notices: [],
  };
}
