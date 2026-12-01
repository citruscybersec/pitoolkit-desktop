// Reads for the export. Each function reads one kind of record with its own
// query and returns plain rows; `kinds.ts` turns them into spreadsheet rows.
//
// Every record carries the title of its case and, where there is one, the
// name of the contact it refers to. The joins are LEFT joins, so a contact
// deleted after use leaves the typed name (or an empty cell), never a
// missing row.

import { getDb } from '../../lib/db';
import { extraFeesSql, jobTotalSql, listInvoices, type Invoice } from '../billing/repo';

/** Narrows what is read. Dates are inclusive `YYYY-MM-DD`. */
export interface Scope {
  /** Only this case's records. */
  caseId?: number;
  /** Only records dated on or after this day. */
  from?: string;
  /** Only records dated on or before this day. */
  to?: string;
}

type Id = number;
type Text = string;
type Maybe = string | null;

export interface CaseRow {
  id: Id; title: Text; status: Text; caseType: Text; client: Text; clientContactId: Id | null;
  clientName: Maybe; clientOrganisation: Maybe; clientReference: Text; jurisState: Text; jurisCounty: Text;
  jurisCourt: Text; jurisdiction: Text; courtCaseNumber: Text; dueDate: Maybe; summary: Text;
  closedAt: Maybe; createdAt: Text; folderPath: Text;
  /** The ids of the services provided, as a JSON array. */
  servicesJson: Text;
}

export interface ContactRow {
  id: Id; kind: Text; name: Text; organisationId: Id | null; organisationName: Maybe; role: Text;
  email: Text; phone: Text; address: Text; notes: Text; isClient: number; createdAt: Text;
  website: Text;
  /** The ids of the contact's categories, as a JSON array. */
  categoriesJson: Text;
}

export interface CaseContactRow {
  id: Id; caseId: Id; caseTitle: Text; contactId: Id; contactName: Maybe; relationship: Text; notes: Text;
}

export interface TaskRow {
  id: Id; caseId: Id | null; caseTitle: Maybe; title: Text; notes: Text; dueDate: Maybe; doneAt: Maybe;
}

export interface EmailRow {
  id: Id; caseId: Id; caseTitle: Text; fileName: Text; subject: Text; senderName: Text; senderEmail: Text;
  sentAt: Maybe; isIntake: number;
}

export interface ServiceJobRow {
  id: Id; caseId: Id; caseTitle: Text; recipientName: Text; recipientContactId: Id | null;
  recipientContactName: Maybe; documents: Text; serviceAddress: Text; deadline: Maybe; courtDate: Maybe; instructions: Text;
  status: Text; servedAt: Maybe; servedTo: Text; servedRelationship: Text; servedMethod: Text;
  servedAddress: Text; servedDescription: Text; outcomeNotes: Text; feeCents: number; invoiceId: Id | null;
  invoiceNumber: Maybe;
  /** The job's extra fees, as `extraFeesSql` gives them. */
  extrasJson: Text;
}

export interface ServiceAttemptRow {
  id: Id; jobId: Id; caseId: Id; caseTitle: Text; recipientName: Text; attemptedAt: Text; address: Text;
  outcome: Text; notes: Text;
}

export interface SessionRow {
  id: Id; caseId: Id; caseTitle: Text; sessionDate: Text; startedAt: Maybe; endedAt: Maybe; subject: Text;
  location: Text; investigator: Text; conditions: Text; summary: Text;
}

export interface EntryRow {
  id: Id; sessionId: Id; sessionDate: Text; caseId: Id; caseTitle: Text; occurredAt: Text; observation: Text;
  location: Text;
}

export interface EvidenceRow {
  id: Id; caseId: Id; caseTitle: Text; kind: Text; title: Text; description: Text; collectedAt: Maybe;
  location: Text; source: Text; sessionId: Id | null; siteLighting: Text; siteTraffic: Text;
  siteMeasurements: Text;
}

export interface EvidenceFileRow {
  id: Id; evidenceId: Id; evidenceTitle: Text; caseId: Id; caseTitle: Text; fileName: Text;
}

export interface TimeRow {
  id: Id; caseId: Id; caseTitle: Text; workDate: Text; minutes: number; description: Text; rateCents: number;
  billable: number; invoiceId: Id | null; invoiceNumber: Maybe; invoiceStatus: Maybe;
}

export interface ExpenseRow {
  id: Id; caseId: Id; caseTitle: Text; expenseDate: Text; description: Text; amountCents: number;
  billable: number; invoiceId: Id | null; invoiceNumber: Maybe; invoiceStatus: Maybe;
}

export interface ServiceFeeRow {
  id: Id; caseId: Id; caseTitle: Text; recipientName: Text; status: Text; feeDate: Maybe; feeCents: number;
  invoiceId: Id | null; invoiceNumber: Maybe; invoiceStatus: Maybe;
  /** The job's extra fees, as `extraFeesSql` gives them. */
  extrasJson: Text;
}

export interface InvoiceLineRow {
  id: Id; invoiceId: Id; invoiceNumber: Text; caseId: Id; caseTitle: Text; description: Text;
  amountCents: number; sortOrder: number;
}

export interface UpdateRow {
  id: Id; caseId: Id; caseTitle: Text; sentAt: Text; contactId: Id | null; contactName: Maybe; recipient: Text;
  method: Text; summary: Text; nextUpdateDue: Maybe;
}

export interface EventRow {
  id: Id; caseId: Id | null; caseTitle: Maybe; title: Text; kind: Text; eventDate: Text; startTime: Maybe;
  endTime: Maybe; location: Text; notes: Text; doneAt: Maybe;
}

/** Builds a WHERE clause from conditions that use `$n` placeholders in order. */
class Where {
  private readonly conditions: string[] = [];
  readonly params: unknown[] = [];

  /** Adds `column = value`-style conditions; `{}` stands for the next placeholder. */
  add(template: string, value: unknown): this {
    this.params.push(value);
    this.conditions.push(template.replace(/\{\}/g, () => `$${this.params.length}`));
    return this;
  }

  get sql(): string {
    return this.conditions.length > 0 ? ` WHERE ${this.conditions.join(' AND ')}` : '';
  }
}

function caseWhere(scope: Scope, column: string): Where {
  const where = new Where();
  if (scope.caseId !== undefined) where.add(`${column} = {}`, scope.caseId);
  return where;
}

/** Adds the inclusive date range on `column` to `where`. */
function dateRange(where: Where, scope: Scope, column: string): Where {
  if (scope.from !== undefined) where.add(`${column} >= {}`, scope.from);
  if (scope.to !== undefined) where.add(`${column} <= {}`, scope.to);
  return where;
}

export async function fetchCases(scope: Scope): Promise<CaseRow[]> {
  const where = caseWhere(scope, 'c.id');
  const db = await getDb();
  return db.select<CaseRow>(
    `SELECT c.id, c.title, c.status, c.case_type AS caseType, c.client, c.client_contact_id AS clientContactId,
       k.name AS clientName, o.name AS clientOrganisation, c.client_reference AS clientReference,
       c.juris_state AS jurisState, c.juris_county AS jurisCounty, c.juris_court AS jurisCourt,
       c.jurisdiction, c.court_case_number AS courtCaseNumber, c.due_date AS dueDate, c.summary,
       c.closed_at AS closedAt, c.created_at AS createdAt, c.folder_path AS folderPath,
       (SELECT json_group_array(s.service) FROM case_services s WHERE s.case_id = c.id) AS servicesJson
     FROM cases c
     LEFT JOIN contacts k ON k.id = c.client_contact_id
     LEFT JOIN contacts o ON o.id = k.organisation_id${where.sql}
     ORDER BY c.id`,
    where.params,
  );
}

export async function fetchContacts(scope: Scope): Promise<ContactRow[]> {
  const where = new Where();
  if (scope.caseId !== undefined) {
    // Every contact the case refers to: its people, its client, who it was billed to,
    // who papers were served on, and who was sent an update.
    where.add(
      `k.id IN (
         SELECT contact_id FROM case_contacts WHERE case_id = {}
         UNION SELECT client_contact_id FROM cases WHERE id = {} AND client_contact_id IS NOT NULL
         UNION SELECT bill_to_contact_id FROM invoices WHERE case_id = {} AND bill_to_contact_id IS NOT NULL
         UNION SELECT recipient_contact_id FROM service_jobs WHERE case_id = {} AND recipient_contact_id IS NOT NULL
         UNION SELECT contact_id FROM client_updates WHERE case_id = {} AND contact_id IS NOT NULL)`,
      scope.caseId,
    );
  }
  const db = await getDb();
  return db.select<ContactRow>(
    `SELECT k.id, k.kind, k.name, k.organisation_id AS organisationId, o.name AS organisationName, k.role,
       k.email, k.phone, k.address, k.notes, k.is_client AS isClient, k.created_at AS createdAt, k.website,
       (SELECT json_group_array(g.category) FROM contact_categories g WHERE g.contact_id = k.id) AS categoriesJson
     FROM contacts k LEFT JOIN contacts o ON o.id = k.organisation_id${where.sql}
     ORDER BY k.id`,
    where.params,
  );
}

export async function fetchCaseContacts(scope: Scope): Promise<CaseContactRow[]> {
  const where = caseWhere(scope, 'cc.case_id');
  const db = await getDb();
  return db.select<CaseContactRow>(
    `SELECT cc.id, cc.case_id AS caseId, c.title AS caseTitle, cc.contact_id AS contactId,
       k.name AS contactName, cc.relationship, cc.notes
     FROM case_contacts cc JOIN cases c ON c.id = cc.case_id LEFT JOIN contacts k ON k.id = cc.contact_id${where.sql}
     ORDER BY cc.id`,
    where.params,
  );
}

export async function fetchTasks(scope: Scope): Promise<TaskRow[]> {
  const where = caseWhere(scope, 't.case_id');
  const db = await getDb();
  return db.select<TaskRow>(
    `SELECT t.id, t.case_id AS caseId, c.title AS caseTitle, t.title, t.notes, t.due_date AS dueDate,
       t.done_at AS doneAt
     FROM tasks t LEFT JOIN cases c ON c.id = t.case_id${where.sql} ORDER BY t.id`,
    where.params,
  );
}

export async function fetchEmails(scope: Scope): Promise<EmailRow[]> {
  const where = caseWhere(scope, 'e.case_id');
  const db = await getDb();
  return db.select<EmailRow>(
    `SELECT e.id, e.case_id AS caseId, c.title AS caseTitle, e.file_name AS fileName, e.subject,
       e.sender_name AS senderName, e.sender_email AS senderEmail, e.sent_at AS sentAt, e.is_intake AS isIntake
     FROM case_emails e JOIN cases c ON c.id = e.case_id${where.sql} ORDER BY e.id`,
    where.params,
  );
}

export async function fetchServiceJobs(scope: Scope): Promise<ServiceJobRow[]> {
  const where = caseWhere(scope, 's.case_id');
  const db = await getDb();
  return db.select<ServiceJobRow>(
    `SELECT s.id, s.case_id AS caseId, c.title AS caseTitle, s.recipient_name AS recipientName,
       s.recipient_contact_id AS recipientContactId, k.name AS recipientContactName, s.documents,
       s.service_address AS serviceAddress, s.deadline, s.court_date AS courtDate, s.instructions, s.status,
       s.served_at AS servedAt,
       s.served_to AS servedTo, s.served_relationship AS servedRelationship, s.served_method AS servedMethod,
       s.served_address AS servedAddress, s.served_description AS servedDescription,
       s.outcome_notes AS outcomeNotes, s.fee_cents AS feeCents, s.invoice_id AS invoiceId,
       i.number AS invoiceNumber, ${extraFeesSql('s')} AS extrasJson
     FROM service_jobs s JOIN cases c ON c.id = s.case_id
       LEFT JOIN contacts k ON k.id = s.recipient_contact_id
       LEFT JOIN invoices i ON i.id = s.invoice_id${where.sql}
     ORDER BY s.id`,
    where.params,
  );
}

export async function fetchServiceAttempts(scope: Scope): Promise<ServiceAttemptRow[]> {
  const where = caseWhere(scope, 's.case_id');
  const db = await getDb();
  return db.select<ServiceAttemptRow>(
    `SELECT a.id, a.job_id AS jobId, s.case_id AS caseId, c.title AS caseTitle, s.recipient_name AS recipientName,
       a.attempted_at AS attemptedAt, a.address, a.outcome, a.notes
     FROM service_attempts a JOIN service_jobs s ON s.id = a.job_id JOIN cases c ON c.id = s.case_id${where.sql}
     ORDER BY a.id`,
    where.params,
  );
}

export async function fetchSessions(scope: Scope): Promise<SessionRow[]> {
  const where = caseWhere(scope, 's.case_id');
  const db = await getDb();
  return db.select<SessionRow>(
    `SELECT s.id, s.case_id AS caseId, c.title AS caseTitle, s.session_date AS sessionDate,
       s.started_at AS startedAt, s.ended_at AS endedAt, s.subject, s.location, s.investigator, s.conditions,
       s.summary
     FROM surveillance_sessions s JOIN cases c ON c.id = s.case_id${where.sql} ORDER BY s.id`,
    where.params,
  );
}

export async function fetchEntries(scope: Scope): Promise<EntryRow[]> {
  const where = caseWhere(scope, 's.case_id');
  const db = await getDb();
  return db.select<EntryRow>(
    `SELECT e.id, e.session_id AS sessionId, s.session_date AS sessionDate, s.case_id AS caseId,
       c.title AS caseTitle, e.occurred_at AS occurredAt, e.observation, e.location
     FROM surveillance_entries e JOIN surveillance_sessions s ON s.id = e.session_id
       JOIN cases c ON c.id = s.case_id${where.sql}
     ORDER BY e.id`,
    where.params,
  );
}

export async function fetchEvidence(scope: Scope): Promise<EvidenceRow[]> {
  const where = caseWhere(scope, 'v.case_id');
  const db = await getDb();
  return db.select<EvidenceRow>(
    `SELECT v.id, v.case_id AS caseId, c.title AS caseTitle, v.kind, v.title, v.description,
       v.collected_at AS collectedAt, v.location, v.source, v.surveillance_session_id AS sessionId,
       v.site_lighting AS siteLighting, v.site_traffic AS siteTraffic, v.site_measurements AS siteMeasurements
     FROM evidence v JOIN cases c ON c.id = v.case_id${where.sql} ORDER BY v.id`,
    where.params,
  );
}

export async function fetchEvidenceFiles(scope: Scope): Promise<EvidenceFileRow[]> {
  const where = caseWhere(scope, 'v.case_id');
  const db = await getDb();
  return db.select<EvidenceFileRow>(
    `SELECT f.id, f.evidence_id AS evidenceId, v.title AS evidenceTitle, v.case_id AS caseId,
       c.title AS caseTitle, f.file_name AS fileName
     FROM evidence_files f JOIN evidence v ON v.id = f.evidence_id JOIN cases c ON c.id = v.case_id${where.sql}
     ORDER BY f.id`,
    where.params,
  );
}

export async function fetchTimeEntries(scope: Scope): Promise<TimeRow[]> {
  const where = dateRange(caseWhere(scope, 't.case_id'), scope, 't.work_date');
  const db = await getDb();
  return db.select<TimeRow>(
    `SELECT t.id, t.case_id AS caseId, c.title AS caseTitle, t.work_date AS workDate, t.minutes, t.description,
       t.rate_cents AS rateCents, t.billable, t.invoice_id AS invoiceId, i.number AS invoiceNumber,
       i.status AS invoiceStatus
     FROM time_entries t JOIN cases c ON c.id = t.case_id LEFT JOIN invoices i ON i.id = t.invoice_id${where.sql}
     ORDER BY t.work_date, t.id`,
    where.params,
  );
}

export async function fetchExpenses(scope: Scope): Promise<ExpenseRow[]> {
  const where = dateRange(caseWhere(scope, 'e.case_id'), scope, 'e.expense_date');
  const db = await getDb();
  return db.select<ExpenseRow>(
    `SELECT e.id, e.case_id AS caseId, c.title AS caseTitle, e.expense_date AS expenseDate, e.description,
       e.amount_cents AS amountCents, e.billable, e.invoice_id AS invoiceId, i.number AS invoiceNumber,
       i.status AS invoiceStatus
     FROM expenses e JOIN cases c ON c.id = e.case_id LEFT JOIN invoices i ON i.id = e.invoice_id${where.sql}
     ORDER BY e.expense_date, e.id`,
    where.params,
  );
}

/**
 * Invoices, oldest first. The total is billing's own figure: worked out from
 * the items for a draft, and the total stored when it was sent for any other
 * invoice (a voided invoice keeps its total). Billing's `listInvoices` is
 * used so the two never disagree. The date range is on the issue date.
 */
export async function fetchInvoices(scope: Scope): Promise<Invoice[]> {
  const invoices = await listInvoices(scope.caseId === undefined ? {} : { caseId: scope.caseId });
  return invoices
    .filter((invoice) => scope.from === undefined || invoice.issueDate >= scope.from)
    .filter((invoice) => scope.to === undefined || invoice.issueDate <= scope.to)
    .sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.id - b.id);
}

// A fee's date for a billing range: the day the papers were served, or, for a
// job not served, the day it was added (the local day, as the PI saw it).
const SERVICE_FEE_DATE = `COALESCE(substr(s.served_at, 1, 10), date(s.created_at, 'localtime'))`;

/** Service jobs that carry a fee or extra fees, for the billing export. A job with neither is left out. */
export async function fetchServiceFees(scope: Scope): Promise<ServiceFeeRow[]> {
  const where = dateRange(caseWhere(scope, 's.case_id'), scope, SERVICE_FEE_DATE);
  where.add(`${jobTotalSql('s')} > {}`, 0);
  const db = await getDb();
  return db.select<ServiceFeeRow>(
    `SELECT s.id, s.case_id AS caseId, c.title AS caseTitle, s.recipient_name AS recipientName, s.status,
       ${SERVICE_FEE_DATE} AS feeDate, s.fee_cents AS feeCents, s.invoice_id AS invoiceId,
       i.number AS invoiceNumber, i.status AS invoiceStatus, ${extraFeesSql('s')} AS extrasJson
     FROM service_jobs s JOIN cases c ON c.id = s.case_id
       LEFT JOIN invoices i ON i.id = s.invoice_id${where.sql}
     ORDER BY feeDate, s.id`,
    where.params,
  );
}

/** Typed lines on the invoices that `fetchInvoices` would give for the same scope. */
export async function fetchInvoiceLines(scope: Scope): Promise<InvoiceLineRow[]> {
  const where = dateRange(caseWhere(scope, 'i.case_id'), scope, 'i.issue_date');
  const db = await getDb();
  return db.select<InvoiceLineRow>(
    `SELECT l.id, l.invoice_id AS invoiceId, i.number AS invoiceNumber, i.case_id AS caseId, c.title AS caseTitle,
       l.description, l.amount_cents AS amountCents, l.sort_order AS sortOrder
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN cases c ON c.id = i.case_id${where.sql}
     ORDER BY i.issue_date, i.id, l.sort_order, l.id`,
    where.params,
  );
}

export async function fetchUpdates(scope: Scope): Promise<UpdateRow[]> {
  const where = caseWhere(scope, 'u.case_id');
  const db = await getDb();
  return db.select<UpdateRow>(
    `SELECT u.id, u.case_id AS caseId, c.title AS caseTitle, u.sent_at AS sentAt, u.contact_id AS contactId,
       k.name AS contactName, u.recipient, u.method, u.summary, u.next_update_due AS nextUpdateDue
     FROM client_updates u JOIN cases c ON c.id = u.case_id LEFT JOIN contacts k ON k.id = u.contact_id${where.sql}
     ORDER BY u.id`,
    where.params,
  );
}

export async function fetchEvents(scope: Scope): Promise<EventRow[]> {
  const where = caseWhere(scope, 'e.case_id');
  const db = await getDb();
  return db.select<EventRow>(
    `SELECT e.id, e.case_id AS caseId, c.title AS caseTitle, e.title, e.kind, e.event_date AS eventDate,
       e.start_time AS startTime, e.end_time AS endTime, e.location, e.notes, e.done_at AS doneAt
     FROM calendar_events e LEFT JOIN cases c ON c.id = e.case_id${where.sql} ORDER BY e.event_date, e.id`,
    where.params,
  );
}

/** Title of a case, or null if it no longer exists. */
export async function fetchCaseTitle(caseId: number): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select<{ title: string }>('SELECT title FROM cases WHERE id = $1', [caseId]);
  return rows[0]?.title ?? null;
}
