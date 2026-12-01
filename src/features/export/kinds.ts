// The files an export can hold: each one's name, its plain-English headings,
// and how a record becomes a row. The rows are built from `repo.ts` reads.

import { CASE_SERVICE_LABELS, CASE_SERVICES, CASE_TYPE_LABELS } from '../../shared/cases';
import { CONTACT_CATEGORIES, CONTACT_CATEGORY_LABELS } from '../../shared/contacts';
import { sumCents, timeAmountCents } from '../billing/amounts';
import { extraFeesFrom } from '../billing/repo';
import { date, dateTime, hours, int, money, utcStamp, yesNo, type Cell } from './csv';
import * as repo from './repo';
import type { Scope } from './repo';

export interface ExportKind {
  id: string;
  /** The file's name, with `.csv`. */
  fileName: string;
  /** What the file holds, for the README and the result screen. */
  description: string;
  headings: readonly string[];
  read(scope: Scope): Promise<Cell[][]>;
}

// Labels for stored codes. A code this version does not know is written as it is.
const label = (labels: Record<string, string>, code: string | null | undefined): string =>
  code ? (labels[code] ?? code) : '';

const CASE_STATUS: Record<string, string> = { open: 'Open', on_hold: 'On hold', closed: 'Closed' };
const CASE_TYPE: Record<string, string> = CASE_TYPE_LABELS;

/** Stored ids, as a JSON array, by label in the app's order, separated by semicolons; an id this version does not know as it is. */
function labelsCell(json: string, order: readonly string[], labels: Record<string, string>): string {
  let ids: unknown = [];
  try {
    ids = JSON.parse(json);
  } catch {
    ids = [];
  }
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const known = order.filter((id) => list.includes(id)).map((id) => labels[id]);
  return [...known, ...list.filter((id) => !order.includes(id))].join('; ');
}

/** A job's extra fees in one cell, "Out of county 25.00; Rush 40.00", and the fee with them. */
function extraFeeCells(feeCents: number, json: string): [string, Cell] {
  const extras = extraFeesFrom(json);
  return [
    extras.map((fee) => `${fee.name} ${(money(fee.amountCents) as { numeric: string }).numeric}`).join('; '),
    money(sumCents([feeCents, ...extras.map((fee) => fee.amountCents)])),
  ];
}

const servicesCell = (json: string) => labelsCell(json, CASE_SERVICES, CASE_SERVICE_LABELS);
const categoriesCell = (json: string) => labelsCell(json, CONTACT_CATEGORIES, CONTACT_CATEGORY_LABELS);
const CONTACT_KIND: Record<string, string> = { person: 'Person', organisation: 'Organization' };
const RELATIONSHIP: Record<string, string> = {
  client: 'Client', attorney: 'Attorney', paralegal: 'Paralegal', subject: 'Subject', witness: 'Witness',
  opposing_party: 'Opposing party', other: 'Other',
};
const SERVICE_STATUS: Record<string, string> = {
  open: 'Open', served: 'Served', not_served: 'Not served', cancelled: 'Cancelled',
};
const SERVICE_METHOD: Record<string, string> = {
  personal: 'Personal service', substituted: 'Substituted service', posting: 'Posting', mail: 'Mail', other: 'Other',
};
const ATTEMPT_OUTCOME: Record<string, string> = {
  served: 'Served', no_answer: 'No answer', not_at_address: 'Not at address', refused: 'Refused',
  bad_address: 'Bad address', other: 'Other',
};
const EVIDENCE_KIND: Record<string, string> = {
  social_media: 'Social media', photo: 'Photo', video: 'Video', document: 'Document',
  site_survey: 'Site survey', other: 'Other',
};
const INVOICE_STATUS: Record<string, string> = { draft: 'Draft', sent: 'Sent', paid: 'Paid', void: 'Void' };
const UPDATE_METHOD: Record<string, string> = {
  email: 'Email', phone: 'Phone', in_person: 'In person', text: 'Text message', letter: 'Letter', other: 'Other',
};
const EVENT_KIND: Record<string, string> = {
  event: 'Event', meeting: 'Meeting', court_date: 'Court date', deadline: 'Deadline', reminder: 'Reminder',
  training: 'Training', license_renewal: 'License renewal',
};

/** The client as the case screen shows it: the linked contact (and firm), else the older typed text. */
function clientName(row: repo.CaseRow): string {
  if (row.clientName !== null) return [row.clientName, row.clientOrganisation].filter(Boolean).join(', ');
  return row.client;
}

const casesKind: ExportKind = {
  id: 'cases',
  fileName: 'Cases.csv',
  description: 'Every case, with its client, court and status. Closed cases are included and marked.',
  headings: [
    'Case ID', 'Case title', 'Status', 'Case type', 'Services provided', 'Client', 'Client contact ID', 'Client (typed in older versions)',
    'Client reference', 'State', 'County', 'Court', 'Jurisdiction (typed in older versions)', 'Court case number',
    'Due date', 'Closed', 'Summary', 'Case folder', 'Created (UTC)',
  ],
  async read(scope) {
    return (await repo.fetchCases(scope)).map((r) => [
      int(r.id), r.title, label(CASE_STATUS, r.status), label(CASE_TYPE, r.caseType), servicesCell(r.servicesJson), clientName(r),
      int(r.clientContactId), r.client, r.clientReference, r.jurisState, r.jurisCounty, r.jurisCourt,
      r.jurisdiction, r.courtCaseNumber, date(r.dueDate), dateTime(r.closedAt), r.summary, r.folderPath,
      utcStamp(r.createdAt),
    ]);
  },
};

const contactsKind: ExportKind = {
  id: 'contacts',
  fileName: 'Contacts.csv',
  description: 'The people and organizations in your contacts. For one case, only those the case refers to.',
  headings: [
    'Contact ID', 'Name', 'Kind', 'Organization', 'Organization ID', 'Role', 'Email', 'Phone', 'Address',
    'Website', 'Client', 'Categories', 'Notes', 'Created (UTC)',
  ],
  async read(scope) {
    return (await repo.fetchContacts(scope)).map((r) => [
      int(r.id), r.name, label(CONTACT_KIND, r.kind), r.organisationName ?? '', int(r.organisationId), r.role,
      r.email, r.phone, r.address, r.website, yesNo(r.isClient), categoriesCell(r.categoriesJson), r.notes,
      utcStamp(r.createdAt),
    ]);
  },
};

const peopleKind: ExportKind = {
  id: 'people',
  fileName: 'People on cases.csv',
  description: 'Who is involved in each case and how (client, attorney, witness and so on).',
  headings: ['Link ID', 'Case ID', 'Case title', 'Contact ID', 'Contact name', 'Relationship', 'Notes'],
  async read(scope) {
    return (await repo.fetchCaseContacts(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, int(r.contactId), r.contactName ?? '',
      label(RELATIONSHIP, r.relationship), r.notes,
    ]);
  },
};

const tasksKind: ExportKind = {
  id: 'tasks',
  fileName: 'Tasks.csv',
  description: 'Tasks, done and not done. Tasks that belong to no case have an empty case title.',
  headings: ['Task ID', 'Case ID', 'Case title', 'Task', 'Notes', 'Due date', 'Done', 'Completed'],
  async read(scope) {
    return (await repo.fetchTasks(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle ?? '', r.title, r.notes, date(r.dueDate), yesNo(r.doneAt !== null),
      dateTime(r.doneAt),
    ]);
  },
};

const emailsKind: ExportKind = {
  id: 'emails',
  fileName: 'Case emails.csv',
  description: 'Emails saved into cases: who sent each one, when, and the name of its file in the case folder.',
  headings: [
    'Email ID', 'Case ID', 'Case title', 'File name', 'Subject', 'Sender name', 'Sender email', 'Sent',
    'Request that opened the case',
  ],
  async read(scope) {
    return (await repo.fetchEmails(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, r.fileName, r.subject, r.senderName, r.senderEmail,
      dateTime(r.sentAt), yesNo(r.isIntake),
    ]);
  },
};

const jobsKind: ExportKind = {
  id: 'service-jobs',
  fileName: 'Service jobs.csv',
  description: 'Papers to be served: who, where, the court date, the outcome, the flat fee and any extra fees. Jobs not served are included.',
  headings: [
    'Job ID', 'Case ID', 'Case title', 'Recipient', 'Recipient contact ID', 'Recipient contact name', 'Documents',
    'Service address', 'Serve by', 'Court date', 'Instructions', 'Status', 'Served', 'Served to', 'Relationship to recipient',
    'Method', 'Address where served', 'Description of person served', 'Outcome notes', 'Fee', 'Extra fees',
    'Fee with extra fees', 'Invoice ID', 'Invoice number',
  ],
  async read(scope) {
    return (await repo.fetchServiceJobs(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, r.recipientName, int(r.recipientContactId), r.recipientContactName ?? '',
      r.documents, r.serviceAddress, date(r.deadline), date(r.courtDate), r.instructions, label(SERVICE_STATUS, r.status),
      dateTime(r.servedAt), r.servedTo, r.servedRelationship, label(SERVICE_METHOD, r.servedMethod),
      r.servedAddress, r.servedDescription, r.outcomeNotes, money(r.feeCents), ...extraFeeCells(r.feeCents, r.extrasJson),
      int(r.invoiceId),
      r.invoiceNumber ?? '',
    ]);
  },
};

const attemptsKind: ExportKind = {
  id: 'service-attempts',
  fileName: 'Service attempts.csv',
  description: 'Each attempt to serve papers: when, where and what happened.',
  headings: ['Attempt ID', 'Job ID', 'Case ID', 'Case title', 'Recipient', 'Attempted', 'Address', 'Outcome', 'Notes'],
  async read(scope) {
    return (await repo.fetchServiceAttempts(scope)).map((r) => [
      int(r.id), int(r.jobId), int(r.caseId), r.caseTitle, r.recipientName, dateTime(r.attemptedAt), r.address,
      label(ATTEMPT_OUTCOME, r.outcome), r.notes,
    ]);
  },
};

const sessionsKind: ExportKind = {
  id: 'surveillance-sessions',
  fileName: 'Surveillance sessions.csv',
  description: 'Each surveillance session: date, start and end, subject, place and summary.',
  headings: [
    'Session ID', 'Case ID', 'Case title', 'Date', 'Started', 'Ended', 'Subject', 'Location', 'Investigator',
    'Conditions', 'Summary',
  ],
  async read(scope) {
    return (await repo.fetchSessions(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, date(r.sessionDate), dateTime(r.startedAt), dateTime(r.endedAt),
      r.subject, r.location, r.investigator, r.conditions, r.summary,
    ]);
  },
};

const entriesKind: ExportKind = {
  id: 'surveillance-entries',
  fileName: 'Surveillance entries.csv',
  description: 'The timed log entries of each surveillance session.',
  headings: [
    'Entry ID', 'Session ID', 'Session date', 'Case ID', 'Case title', 'Time', 'Observation', 'Location',
  ],
  async read(scope) {
    return (await repo.fetchEntries(scope)).map((r) => [
      int(r.id), int(r.sessionId), date(r.sessionDate), int(r.caseId), r.caseTitle, dateTime(r.occurredAt),
      r.observation, r.location,
    ]);
  },
};

const evidenceKind: ExportKind = {
  id: 'evidence',
  fileName: 'Evidence.csv',
  description: 'Evidence items: what, where it came from, and any site survey notes.',
  headings: [
    'Evidence ID', 'Case ID', 'Case title', 'Kind', 'Title', 'Description', 'Collected', 'Location', 'Source',
    'Surveillance session ID', 'Site lighting', 'Site traffic', 'Site measurements',
  ],
  async read(scope) {
    return (await repo.fetchEvidence(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, label(EVIDENCE_KIND, r.kind), r.title, r.description,
      dateTime(r.collectedAt), r.location, r.source, int(r.sessionId), r.siteLighting, r.siteTraffic,
      r.siteMeasurements,
    ]);
  },
};

const evidenceFilesKind: ExportKind = {
  id: 'evidence-files',
  fileName: 'Evidence files.csv',
  description: 'The names of the files in the case folders that belong to each evidence item. The files are not copied.',
  headings: ['Evidence file ID', 'Evidence ID', 'Evidence title', 'Case ID', 'Case title', 'File name'],
  async read(scope) {
    return (await repo.fetchEvidenceFiles(scope)).map((r) => [
      int(r.id), int(r.evidenceId), r.evidenceTitle, int(r.caseId), r.caseTitle, r.fileName,
    ]);
  },
};

const timeKind: ExportKind = {
  id: 'time-entries',
  fileName: 'Time entries.csv',
  description: 'Time worked, with the rate and the amount, and the invoice it is on, if any.',
  headings: [
    'Time entry ID', 'Case ID', 'Case title', 'Date', 'Minutes', 'Hours', 'Description', 'Hourly rate', 'Amount',
    'Billable', 'Invoice ID', 'Invoice number', 'Invoice status',
  ],
  async read(scope) {
    return (await repo.fetchTimeEntries(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, date(r.workDate), int(r.minutes), hours(r.minutes), r.description,
      money(r.rateCents),
      // Billing's own rounding rule, so this agrees with the invoice.
      money(timeAmountCents(r.minutes, r.rateCents)),
      yesNo(r.billable), int(r.invoiceId), r.invoiceNumber ?? '', label(INVOICE_STATUS, r.invoiceStatus),
    ]);
  },
};

const expensesKind: ExportKind = {
  id: 'expenses',
  fileName: 'Expenses.csv',
  description: 'Expenses, with the invoice each is on, if any.',
  headings: [
    'Expense ID', 'Case ID', 'Case title', 'Date', 'Description', 'Amount', 'Billable', 'Invoice ID',
    'Invoice number', 'Invoice status',
  ],
  async read(scope) {
    return (await repo.fetchExpenses(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, date(r.expenseDate), r.description, money(r.amountCents),
      yesNo(r.billable), int(r.invoiceId), r.invoiceNumber ?? '', label(INVOICE_STATUS, r.invoiceStatus),
    ]);
  },
};

const invoicesKind: ExportKind = {
  id: 'invoices',
  fileName: 'Invoices.csv',
  description:
    'Invoices with their totals. Voided invoices are included and marked Void. A draft’s total is worked out from its items; any other invoice shows the total fixed when it was sent.',
  headings: [
    'Invoice ID', 'Invoice number', 'Case ID', 'Case title', 'Status', 'Issue date', 'Due date', 'Bill to',
    'Bill-to contact ID', 'Total', 'Paid', 'Voided', 'Notes', 'Text as issued',
  ],
  async read(scope) {
    return (await repo.fetchInvoices(scope)).map((r) => [
      int(r.id), r.number, int(r.caseId), r.caseTitle, label(INVOICE_STATUS, r.status), date(r.issueDate),
      date(r.dueDate), r.billToName, int(r.billToContactId), money(r.totalCents), date(r.paidAt),
      dateTime(r.voidedAt), r.notes, r.issuedText,
    ]);
  },
};

// Billing exports only. In a full export the fee is a column of Service jobs.csv.
const serviceFeesKind: ExportKind = {
  id: 'service-fees',
  fileName: 'Service fees.csv',
  description:
    'Flat fees for serving papers, with any extra fees, and the invoice each is on, if any. The date is the day the papers were served, or the day the job was added if they have not been served. A cancelled job\'s fee is listed but cannot be charged.',
  headings: [
    'Job ID', 'Case ID', 'Case title', 'Recipient', 'Date', 'Job status', 'Fee', 'Extra fees', 'Fee with extra fees',
    'Can be charged', 'Invoice ID', 'Invoice number', 'Invoice status',
  ],
  async read(scope) {
    return (await repo.fetchServiceFees(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, r.recipientName, date(r.feeDate), label(SERVICE_STATUS, r.status),
      money(r.feeCents), ...extraFeeCells(r.feeCents, r.extrasJson), yesNo(r.status !== 'cancelled'), int(r.invoiceId), r.invoiceNumber ?? '',
      label(INVOICE_STATUS, r.invoiceStatus),
    ]);
  },
};

const invoiceLinesKind: ExportKind = {
  id: 'invoice-lines',
  fileName: 'Invoice lines.csv',
  description:
    'Lines typed straight onto invoices, such as a discount (a negative amount). Time, expenses and service fees on an invoice are in their own files, with the invoice number.',
  headings: ['Line ID', 'Invoice ID', 'Invoice number', 'Case ID', 'Case title', 'Description', 'Amount', 'Order'],
  async read(scope) {
    return (await repo.fetchInvoiceLines(scope)).map((r) => [
      int(r.id), int(r.invoiceId), r.invoiceNumber, int(r.caseId), r.caseTitle, r.description,
      money(r.amountCents), int(r.sortOrder),
    ]);
  },
};

const updatesKind: ExportKind = {
  id: 'client-updates',
  fileName: 'Client updates.csv',
  description: 'What the client was told, when, and how.',
  headings: [
    'Update ID', 'Case ID', 'Case title', 'Sent', 'Recipient', 'Contact ID', 'Contact name', 'Method', 'Summary',
    'Next update due',
  ],
  async read(scope) {
    return (await repo.fetchUpdates(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle, dateTime(r.sentAt), r.recipient, int(r.contactId), r.contactName ?? '',
      label(UPDATE_METHOD, r.method), r.summary, date(r.nextUpdateDue),
    ]);
  },
};

const eventsKind: ExportKind = {
  id: 'calendar-events',
  fileName: 'Calendar events.csv',
  description: 'Dates added to the calendar by hand. Task due dates and serve-by dates are in their own files.',
  headings: [
    'Event ID', 'Case ID', 'Case title', 'Event', 'Kind', 'Date', 'Start time', 'End time', 'Location', 'Notes',
    'Done',
  ],
  async read(scope) {
    return (await repo.fetchEvents(scope)).map((r) => [
      int(r.id), int(r.caseId), r.caseTitle ?? '', r.title, label(EVENT_KIND, r.kind), date(r.eventDate),
      r.startTime ?? '', r.endTime ?? '', r.location, r.notes, yesNo(r.doneAt !== null),
    ]);
  },
};

/** Every kind, in the order the files are written. */
export const ALL_KINDS: readonly ExportKind[] = [
  casesKind, contactsKind, peopleKind, tasksKind, emailsKind, jobsKind, attemptsKind, sessionsKind, entriesKind,
  evidenceKind, evidenceFilesKind, timeKind, expensesKind, invoicesKind, invoiceLinesKind, updatesKind, eventsKind,
];

/**
 * The kinds in a billing export: everything an invoice can be made of (time,
 * expenses, service fees), and the invoices with their typed lines.
 */
export const BILLING_KINDS: readonly ExportKind[] = [timeKind, expensesKind, serviceFeesKind, invoicesKind, invoiceLinesKind];
