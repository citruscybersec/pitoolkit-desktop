import { beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../lib/db';
import { todayIso } from '../../lib/format';
import { createCase, updateCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { getInvoice, updateInvoiceDetails, voidInvoice } from '../billing/repo';
import { createSession, deleteSession, listSessions } from '../surveillance/repo';
import { createTestDb } from '../../test/db';
import {
  ALL_REPORT_SECTIONS,
  businessTags,
  prepareInvestigationReport,
  prepareInvoice,
  prepareProofOfService,
  prepareSurveillanceLog,
} from './data';
import type { TemplateRow } from './engine';
import { seedBusiness, seedCase, type SeededCase } from './fixtures';

let db: Db;
let seeded: SeededCase;

beforeEach(async () => {
  db = await createTestDb();
  await seedBusiness();
  seeded = await seedCase();
});

const rows = (value: unknown) => value as TemplateRow[];

describe('business details', () => {
  it('puts the investigator, address and contact lines under the business name', async () => {
    const { data } = await prepareInvoice(seeded.sentInvoiceId);
    expect(data.business_name).toBe('Northgate Investigations');
    expect(data.business_details).toBe(
      'Jane Q. Smith, License no. PI 28841\n410 J Street, Suite 200\nSacramento, CA 95814\n(916) 555-0110  ·  jane@northgate.example',
    );
  });

  it('leaves no blank lines for details that are not set, and uses the investigator’s name when there is no business name', () => {
    const tags = businessTags({ businessName: '', investigatorName: 'Jane Q. Smith', licenseNumber: '', address: '', phone: '', email: 'jane@example.com' });
    expect(tags.business_name).toBe('Jane Q. Smith');
    expect(tags.business_details).toBe('jane@example.com');
    const none = businessTags({ businessName: '', investigatorName: '', licenseNumber: '', address: '', phone: '', email: '' });
    expect(none.business_name).toBe('');
    expect(none.business_details).toBe('');
  });
});

describe('prepareInvoice', () => {
  it('lists every line of a sent invoice, with its discount, the stored total and the bill-to address', async () => {
    const prepared = await prepareInvoice(seeded.sentInvoiceId);
    const invoice = await getInvoice(seeded.sentInvoiceId);
    expect(prepared.fileName).toBe(`Invoice ${invoice!.number}.docx`);
    expect(prepared.folderPath).toBe(seeded.folderPath);
    expect(prepared.data).toMatchObject({
      invoice_number: invoice!.number,
      issue_date: 'November 26, 2026',
      due_date: 'December 26, 2026',
      status: 'Sent',
      is_void: false,
      is_paid: false,
      paid_date: '',
      bill_to_name: 'Marlow & Pierce LLP',
      bill_to_address: '1200 K Street, Suite 400\nSacramento, CA 95814',
      case_title: 'Harlow v. Brennan Logistics',
      client_reference: 'MP-2026-118',
      total: '$1,089.80',
      total_note: '',
      notes: 'Please pay by check to Northgate Investigations.\nThank you for your business.',
    });
    expect(rows(prepared.data.lines)).toEqual([
      { date: 'Nov 20, 2026', description: 'Surveillance at the subject’s home and the hardware store', quantity: '7 h 30 min', rate: '$85.00/hr', amount: '$637.50' },
      { date: 'Nov 24, 2026', description: 'Evening surveillance', quantity: '4 h 30 min', rate: '$85.00/hr', amount: '$382.50' },
      { date: 'Nov 20, 2026', description: 'Mileage, 64 miles', quantity: '', rate: '', amount: '$44.80' },
      { date: '', description: 'Service of papers on Martin Okafor', quantity: '', rate: 'Flat fee', amount: '$75.00' },
      { date: '', description: 'Courtesy discount', quantity: '', rate: '', amount: '-$50.00' },
    ]);
    expect(prepared.missing).toEqual([]);
    expect(prepared.notices).toEqual([]);
  });

  it('shows the total stored when the invoice was sent, even when its items have changed since', async () => {
    // A service fee changed elsewhere after sending (as the invoice screen warns about).
    await db.execute('UPDATE service_jobs SET fee_cents = 12500 WHERE id = $1', [seeded.servedJobId]);
    const prepared = await prepareInvoice(seeded.sentInvoiceId);
    expect(prepared.data.total).toBe('$1,089.80');
    expect(rows(prepared.data.lines)[3].amount).toBe('$125.00');
    expect(prepared.data.total_note).toBe(
      'The lines listed add up to $1,139.80. The total is $1,089.80, as recorded when this invoice was sent.',
    );
    expect(prepared.notices).toContain(prepared.data.total_note);
  });

  it('keeps the stored total for a voided invoice whose items went back to unbilled, and marks it void', async () => {
    await voidInvoice(seeded.sentInvoiceId, 'release');
    const prepared = await prepareInvoice(seeded.sentInvoiceId);
    expect(prepared.data.is_void).toBe(true);
    expect(prepared.data.status).toBe('Void');
    expect(rows(prepared.data.lines).map((line) => line.description)).toEqual(['Courtesy discount']);
    expect(prepared.data.total).toBe('$1,089.80');
    expect(prepared.data.total_note).toContain('add up to -$50.00');
  });

  it('works out a draft’s total from its items and says it can still change', async () => {
    const prepared = await prepareInvoice(seeded.draftInvoiceId);
    expect(prepared.data.total).toBe('$42.50');
    expect(prepared.data.status).toBe('Draft');
    expect(prepared.data.total_note).toBe('');
    expect(prepared.notices).toEqual(['This invoice is a draft. Its total can still change until it is marked as sent.']);
  });

  it('lists what is missing, with where to fix it, but still prepares the document', async () => {
    await db.execute("DELETE FROM settings WHERE key IN ('business_name', 'investigator_name', 'business_address', 'business_phone', 'business_email')");
    const draft = await getInvoice(seeded.draftInvoiceId);
    await updateInvoiceDetails(seeded.draftInvoiceId, {
      number: draft!.number,
      issueDate: draft!.issueDate,
      dueDate: null,
      billToContactId: null,
      billToName: 'Marlow & Pierce LLP',
      notes: '',
    });
    const prepared = await prepareInvoice(seeded.draftInvoiceId);
    expect(prepared.missing.map((fact) => fact.text)).toEqual([
      'Your business name and your own name are not set, so the top of the document is blank.',
      'Your business address is not set.',
      'Neither your business phone number nor your email address is set.',
      'No bill-to contact is chosen, so no address is shown under Bill to.',
    ]);
    expect(prepared.missing[0].link).toEqual({ to: '/settings?section=business', label: 'Open Settings' });
    expect(prepared.missing[3].link).toEqual({ to: `/billing/invoices/${seeded.draftInvoiceId}`, label: 'Open the invoice' });
    expect(prepared.data.business_name).toBe('');
    expect(prepared.data.due_date).toBe('');
    expect(prepared.data.bill_to_address).toBe('');
  });

  it('points to the contact when the bill-to contact has no address', async () => {
    const bare = await createContact({ kind: 'organisation', name: 'Okafor & Co' });
    const draft = await getInvoice(seeded.draftInvoiceId);
    await updateInvoiceDetails(seeded.draftInvoiceId, { number: draft!.number, issueDate: draft!.issueDate, dueDate: null, billToContactId: bare.id, billToName: 'Okafor & Co', notes: '' });
    const prepared = await prepareInvoice(seeded.draftInvoiceId);
    expect(prepared.missing).toContainEqual({
      text: 'Okafor & Co has no address, so none is shown under Bill to.',
      link: { to: `/contacts/${bare.id}`, label: 'Open the contact' },
    });
  });

  it('refuses an invoice that no longer exists', async () => {
    await expect(prepareInvoice(9999)).rejects.toThrow('This invoice no longer exists.');
  });
});

describe('prepareProofOfService', () => {
  it('gives every recorded fact of a served job, and each attempt', async () => {
    const prepared = await prepareProofOfService(seeded.servedJobId);
    expect(prepared.fileName).toBe('Proof of service - Martin Okafor.docx');
    expect(prepared.data).toMatchObject({
      document_title: 'Proof of service',
      case_title: 'Harlow v. Brennan Logistics',
      court: 'Superior Court of California',
      county: 'Sacramento',
      state: 'California',
      court_case_number: '26CV004512',
      jurisdiction: '',
      client_name: 'Marlow & Pierce LLP',
      documents: 'Deposition subpoena for personal appearance\nNotice of deposition',
      recipient_name: 'Martin Okafor',
      service_address: '88 Elm Court, Elk Grove, CA 95624',
      court_date: 'December 18, 2026',
      served: true,
      status: 'Served',
      served_date: 'November 22, 2026',
      served_time: '7:40 AM',
      service_method: 'Personal service',
      served_address: '88 Elm Court, Elk Grove, CA 95624',
      person_served: 'Martin Okafor',
      relationship: '',
      person_description: 'Male, about 50, 5 ft 10 in, gray hair, glasses.',
      outcome_notes: '',
      has_attempts: true,
      attempt_count: '2',
      server_name: 'Jane Q. Smith',
      server_license_number: 'PI 28841',
    });
    expect(rows(prepared.data.attempts)).toEqual([
      { number: '1', date: 'Nov 21, 2026', time: '6:05 PM', address: '88 Elm Court, Elk Grove, CA 95624', outcome: 'No answer', notes: 'Lights on, no answer. Left no card.' },
      { number: '2', date: 'Nov 22, 2026', time: '7:40 AM', address: '88 Elm Court, Elk Grove, CA 95624', outcome: 'Served', notes: '' },
    ]);
    expect(prepared.data.include_notes).toBe(true);
    expect(prepared.missing).toEqual([]);
    expect(prepared.notices).toEqual([]);
  });

  it('leaves out the notes on each attempt when asked, but keeps every attempt and the outcome notes', async () => {
    const prepared = await prepareProofOfService(seeded.servedJobId, { includeNotes: false });
    expect(prepared.data.include_notes).toBe(false);
    expect(rows(prepared.data.attempts)).toEqual([
      { number: '1', date: 'Nov 21, 2026', time: '6:05 PM', address: '88 Elm Court, Elk Grove, CA 95624', outcome: 'No answer', notes: '' },
      { number: '2', date: 'Nov 22, 2026', time: '7:40 AM', address: '88 Elm Court, Elk Grove, CA 95624', outcome: 'Served', notes: '' },
    ]);
    expect(JSON.stringify(prepared.data)).not.toContain('Lights on');
    const record = await prepareProofOfService(seeded.notServedJobId, { includeNotes: false });
    expect(rows(record.data.attempts)[0].notes).toBe('');
    expect(record.data.outcome_notes).toBe('Neighbor said she moved out in October. No forwarding address found.');
  });

  it('makes a record of attempts, titled so, for a job that was not served', async () => {
    const prepared = await prepareProofOfService(seeded.notServedJobId);
    expect(prepared.fileName).toBe('Record of service attempts - Dana Ruiz.docx');
    expect(prepared.data).toMatchObject({
      document_title: 'Record of service attempts',
      court_date: '',
      served: false,
      status: 'Not served',
      served_date: '',
      served_time: '',
      service_method: '',
      person_served: '',
      outcome_notes: 'Neighbor said she moved out in October. No forwarding address found.',
      attempt_count: '1',
    });
    expect(prepared.notices[0]).toContain('record of the attempts made, not a proof of service');
  });

  it('says an open job has not been served yet, and lists the missing facts with where to fix them', async () => {
    await db.execute("DELETE FROM settings WHERE key = 'license_number'");
    const bare = await createCase({ title: 'Okafor background check', folderPath: 'Z:\\Cases\\Okafor', jurisdiction: 'Placer County' });
    const job = await db.execute("INSERT INTO service_jobs (case_id, recipient_name) VALUES ($1, 'Lee Park')", [bare.id]);
    const prepared = await prepareProofOfService(job.lastInsertId);
    // The exact places: the case's Edit dialog, and the job.
    const editCase = { to: `/cases/${bare.id}/overview?edit=details`, label: 'Edit the case' };
    const openJob = { to: `/service/${job.lastInsertId}`, label: 'Open the job' };
    expect(prepared.data.document_title).toBe('Record of service attempts');
    expect(prepared.data.status).toBe('Not yet served');
    expect(prepared.data.has_attempts).toBe(false);
    expect(prepared.data.attempts).toEqual([]);
    // The free-text jurisdiction of an older case is used when no court details are set.
    expect(prepared.data.jurisdiction).toBe('Placer County');
    expect(prepared.missing).toEqual([
      { text: 'The investigator’s license number is not set.', link: { to: '/settings?section=business', label: 'Open Settings' } },
      { text: 'Court: not recorded.', link: editCase, fromSummary: true },
      { text: 'County: not recorded.', link: editCase, fromSummary: true },
      { text: 'State: not recorded.', link: editCase, fromSummary: true },
      { text: 'Court case number: not recorded.', link: editCase, fromSummary: true },
      { text: 'The documents served: not recorded.', link: openJob, fromSummary: true },
      { text: 'Service has not been recorded.', link: openJob, fromSummary: true },
    ]);
    expect(prepared.notices[0]).toContain('Service has not been recorded on this job');
  });

  it('refuses a job that no longer exists', async () => {
    await expect(prepareProofOfService(9999)).rejects.toThrow('This service job no longer exists.');
  });
});

describe('prepareInvestigationReport', () => {
  it('gathers the case, its sessions with their logs, the evidence and the service jobs, oldest first', async () => {
    const prepared = await prepareInvestigationReport(seeded.caseId);
    expect(prepared.fileName).toBe(`Investigation report - Harlow v. Brennan Logistics - ${todayIso()}.docx`);
    expect(prepared.data).toMatchObject({
      case_title: 'Harlow v. Brennan Logistics',
      client_name: 'Marlow & Pierce LLP',
      client_reference: 'MP-2026-118',
      case_type: 'Insurance defense',
      services: 'Surveillance, Background check',
      case_status: 'Open',
      court: 'Superior Court of California',
      prepared_by: 'Jane Q. Smith, License no. PI 28841',
      include_summary: true,
      include_surveillance: true,
      include_evidence: true,
      include_service: true,
      include_findings: true,
      include_conclusion: true,
      has_service_jobs: true,
    });

    const sessions = rows(prepared.data.sessions);
    expect(sessions.map((s) => [s.number, s.date, s.started, s.ended])).toEqual([
      ['1', 'Friday, November 20, 2026', '6:30 AM', '2:00 PM'],
      ['2', 'Tuesday, November 24, 2026', '9:00 PM', '1:30 AM on Wednesday, November 25, 2026'],
    ]);
    expect(rows(sessions[0].entries)).toHaveLength(5);
    expect(rows(sessions[0].entries)[3]).toEqual({ time: '8:41 AM', observation: 'Subject parked at Ace Hardware & Supply and went inside.', location: '3400 Arden Way' });
    // An entry after midnight shows its date under the time.
    expect(rows(sessions[1].entries)[1]).toEqual({ time: '12:45 AM\nNov 25, 2026', observation: 'Subject left and drove home.', location: '' });
    expect(sessions[1].summary).toBe('');

    const evidence = rows(prepared.data.evidence);
    expect(evidence.map((item) => [item.number, item.title, item.collected])).toEqual([
      ['1', 'Facebook post about a fishing trip', 'November 18, 2026'],
      ['2', 'Video of the subject lifting cement bags', 'November 20, 2026 at 9:05 AM'],
      ['3', 'Loading dock where the injury was reported', 'November 21, 2026 at 3:30 PM'],
    ]);
    expect(evidence[1]).toMatchObject({ kind: 'Video', files: 'IMG_0412.MOV\nIMG_0413.MOV', session: 'Session 1, November 20, 2026' });
    expect(evidence[2]).toMatchObject({ kind: 'Site survey', site_measurements: 'Dock edge 48 in high; ramp 14 ft long.', files: '', session: '' });

    expect(rows(prepared.data.service_jobs)).toEqual([
      {
        recipient: 'Martin Okafor',
        documents: 'Deposition subpoena for personal appearance\nNotice of deposition',
        status: 'Served',
        result: 'Served November 22, 2026 at 7:40 AM, by personal service.',
      },
      { recipient: 'Dana Ruiz', documents: 'Records subpoena', status: 'Not served', result: '1 attempt, the last on November 23, 2026 at 10:00 AM.' },
    ]);
    expect(prepared.missing).toEqual([]);
  });

  it('reads only what the chosen sections need, and marks the others left out', async () => {
    const prepared = await prepareInvestigationReport(seeded.caseId, { ...ALL_REPORT_SECTIONS, surveillance: false, evidence: false, findings: false });
    expect(prepared.data.include_surveillance).toBe(false);
    expect(prepared.data.sessions).toEqual([]);
    expect(prepared.data.evidence).toEqual([]);
    expect(prepared.data.include_findings).toBe(false);
    expect(prepared.data.include_conclusion).toBe(true);
    expect(rows(prepared.data.service_jobs)).toHaveLength(2);
  });

  it('handles a case with no surveillance, evidence or service, and notes a missing summary', async () => {
    const bare = await createCase({ title: 'Okafor background check', folderPath: 'Z:\\Cases\\Okafor', client: 'Dana Whitfield' });
    const prepared = await prepareInvestigationReport(bare.id);
    expect(prepared.data).toMatchObject({ sessions: [], evidence: [], service_jobs: [], has_service_jobs: false, client_name: 'Dana Whitfield', court: '' });
    expect(prepared.missing).toEqual([
      { text: 'The case has no summary, so the Summary section is blank.', link: { to: `/cases/${bare.id}/overview?edit=details`, label: 'Edit the case' } },
    ]);
  });

  it('shows a session with no entries and no times, and a session dated out of order, correctly', async () => {
    await createSession({ caseId: seeded.caseId, sessionDate: '2026-11-01', startedAt: null, endedAt: null, subject: '', location: '', investigator: '', conditions: '', summary: '' });
    const sessions = rows((await prepareInvestigationReport(seeded.caseId)).data.sessions);
    expect(sessions[0]).toMatchObject({ number: '1', date: 'Sunday, November 1, 2026', started: '', ended: '', has_entries: false, entries: [] });
    expect(sessions.map((s) => s.number)).toEqual(['1', '2', '3']);
  });

  it('uses the case title in the file name, made safe for Windows', async () => {
    await updateCase(seeded.caseId, { title: 'Smith v. Jones: "Appeal" <2> / remand?' });
    const prepared = await prepareInvestigationReport(seeded.caseId);
    expect(prepared.fileName).toBe(`Investigation report - Smith v. Jones - Appeal - 2 - remand - ${todayIso()}.docx`);
  });

  it('refuses a case that no longer exists', async () => {
    await expect(prepareInvestigationReport(9999)).rejects.toThrow('This case no longer exists.');
  });
});

describe('prepareSurveillanceLog', () => {
  /** The seeded case's sessions, oldest first. */
  async function seededSessions() {
    return [...(await listSessions(seeded.caseId))].reverse();
  }

  it('covers every session of the case, oldest first, with times, length, who and where, and the entries in order', async () => {
    const prepared = await prepareSurveillanceLog(seeded.caseId, null);
    expect(prepared.template).toBe('surveillance-log');
    expect(prepared.fileName).toBe('Surveillance log - Harlow v. Brennan Logistics - all sessions.docx');
    expect(prepared.data).toMatchObject({
      business_name: 'Northgate Investigations',
      case_title: 'Harlow v. Brennan Logistics',
      client_name: 'Marlow & Pierce LLP',
      client_reference: 'MP-2026-118',
      court_case_number: '26CV004512',
      covers: 'All 2 sessions, oldest first',
      // 7 h 30 min and 4 h 30 min, the second past midnight.
      total_length: '12 h',
      prepared_by: 'Jane Q. Smith, License no. PI 28841',
    });
    const sessions = rows(prepared.data.sessions);
    expect(sessions.map((s) => [s.number, s.date, s.started, s.ended, s.length, s.subject, s.location])).toEqual([
      ['1', 'Friday, November 20, 2026', '6:30 AM', '2:00 PM', '7 h 30 min', 'Robert Harlow', '2217 Fair Oaks Blvd, Sacramento'],
      ['2', 'Tuesday, November 24, 2026', '9:00 PM', '1:30 AM on Wednesday, November 25, 2026', '4 h 30 min', 'Robert Harlow', 'Rio Linda Sports Bar, 6500 Front St'],
    ]);
    expect(rows(sessions[0].entries).map((e) => e.time)).toEqual(['6:30 AM', '8:12 AM', '8:15 AM', '8:41 AM', '9:05 AM']);
    expect(rows(sessions[1].entries)[1]).toEqual({ time: '12:45 AM\nNov 25, 2026', observation: 'Subject left and drove home.', location: '' });
    expect(prepared.missing).toEqual([]);
  });

  it('covers one session, keeping its number among the case’s sessions, with no total', async () => {
    const [, second] = await seededSessions();
    const prepared = await prepareSurveillanceLog(seeded.caseId, second.id);
    expect(prepared.fileName).toBe('Surveillance log - Harlow v. Brennan Logistics - 2026-11-24.docx');
    expect(prepared.data.covers).toBe('Session 2 of 2: November 24, 2026');
    expect(prepared.data.total_length).toBe('');
    expect(rows(prepared.data.sessions).map((s) => s.number)).toEqual(['2']);
  });

  it('lists what is missing for each session, and leaves a session with no end out of the total', async () => {
    const running = await createSession({
      caseId: seeded.caseId, sessionDate: '2026-11-26', startedAt: '2026-11-26T18:00', endedAt: null,
      subject: '', location: '', investigator: '', conditions: '', summary: '',
    });
    const prepared = await prepareSurveillanceLog(seeded.caseId, null);
    expect(prepared.data.total_length).toBe('12 h (not counting 1 session without both a start and an end time)');
    const third = rows(prepared.data.sessions)[2];
    expect(third).toMatchObject({ number: '3', started: '6:00 PM', ended: '', length: '', has_entries: false, entries: [] });
    const link = { to: `/surveillance/${running.id}`, label: 'Open the session' };
    expect(prepared.missing).toEqual([
      { text: 'Session 3 (November 26, 2026) has no end time, so it and the session’s length are blank.', link },
      { text: 'Session 3 (November 26, 2026): the subject is not recorded.', link },
      { text: 'Session 3 (November 26, 2026): the location is not recorded.', link },
      { text: 'Session 3 (November 26, 2026) has no log entries.', link },
    ]);
    // Asked for alone, only that session's facts are listed.
    const [first] = await seededSessions();
    expect((await prepareSurveillanceLog(seeded.caseId, first.id)).missing).toEqual([]);
  });

  it('says so when the case has no sessions, and gives an empty list', async () => {
    const bare = await createCase({ title: 'Okafor background check', folderPath: 'Z:\\Cases\\Okafor' });
    const prepared = await prepareSurveillanceLog(bare.id, null);
    expect(prepared.data).toMatchObject({ sessions: [], covers: 'None recorded', total_length: '', client_name: '' });
    expect(prepared.missing).toEqual([
      {
        text: 'The case has no surveillance sessions, so the log says none was recorded.',
        link: { to: `/cases/${bare.id}/surveillance`, label: 'Open the Surveillance tab' },
      },
    ]);
  });

  it('refuses a session that was deleted, or that belongs to another case, and a case that no longer exists', async () => {
    const [first] = await seededSessions();
    const other = await createCase({ title: 'Other case', folderPath: 'Z:\\Cases\\Other' });
    await expect(prepareSurveillanceLog(other.id, first.id)).rejects.toThrow('This surveillance session no longer exists.');
    await deleteSession(first.id);
    await expect(prepareSurveillanceLog(seeded.caseId, first.id)).rejects.toThrow('This surveillance session no longer exists.');
    await expect(prepareSurveillanceLog(9999, null)).rejects.toThrow('This case no longer exists.');
  });
});
