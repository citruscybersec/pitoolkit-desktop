// A realistic database for the tests and for trying the export by hand:
// two cases (one closed, one in the older typed-text form), every kind of
// record, a voided invoice, a job that was not served and a contact that was
// deleted after use. Every name is made up.

import type { Db } from '../../lib/db';

export interface Seeded {
  openCase: number;
  closedCase: number;
  oldCase: number;
  invoices: { draft: number; sent: number; paid: number; voided: number };
}

export async function seedRealisticData(db: Db): Promise<Seeded> {
  const id = async (sql: string, params: unknown[]) => (await db.execute(sql, params)).lastInsertId;

  const firm = await id(
    `INSERT INTO contacts (kind, name, email, phone, address, is_client, notes) VALUES ('organisation', $1, $2, $3, $4, 1, $5)`,
    ['Marlow & Pierce LLP', 'office@marlowpierce.example', '(916) 555-0142', '1200 K Street\nSuite 400, Sacramento', 'Pays within 30 days.'],
  );
  const dana = await id(
    `INSERT INTO contacts (kind, name, organisation_id, role, email, phone, is_client) VALUES ('person', $1, $2, 'Attorney', $3, $4, 1)`,
    ['Dana Whitfield', firm, 'dwhitfield@marlowpierce.example', '(916) 555-0178'],
  );
  await db.execute(`UPDATE contacts SET website = 'https://www.marlowpierce.example.com' WHERE id = $1`, [firm]);
  await db.execute(`INSERT INTO contact_categories (contact_id, category) VALUES ($1, 'court'), ($1, 'vendor')`, [firm]);
  const witness = await id(`INSERT INTO contacts (kind, name, phone) VALUES ('person', $1, $2)`, ['Zoë Müller', '+1 916 555 0100']);
  const gone = await id(`INSERT INTO contacts (kind, name) VALUES ('person', $1)`, ['Pat Deleted']);

  const openCase = await id(
    `INSERT INTO cases (title, folder_path, case_type, client_contact_id, client_reference, juris_state, juris_county,
       juris_court, court_case_number, due_date, summary)
     VALUES ('Harlow v. Brennan Logistics', 'Z:\\Cases\\Harlow', 'civil', $1, 'MP-2026-118', 'California',
       'Sacramento', 'Superior Court', '00123-26CV', '2026-04-15', 'Serve a deposition subpoena, then watch the yard.')`,
    [firm],
  );
  const closedCase = await id(
    `INSERT INTO cases (title, folder_path, case_type, status, closed_at, client_contact_id)
     VALUES ('Reyes asset search', 'Z:\\Cases\\Reyes', 'not_set', 'closed', '2026-02-20T16:30', $1)`,
    [dana],
  );
  await id(`INSERT INTO case_services (case_id, service) VALUES ($1, 'surveillance'), ($1, 'service_of_process'), ($1, 'later_kind')`, [openCase]);
  await id(`INSERT INTO case_services (case_id, service) VALUES ($1, 'background_check')`, [closedCase]);
  const oldCase = await id(
    `INSERT INTO cases (title, client, jurisdiction, folder_path) VALUES ('Okafor background check', 'Dana Whitfield, Marlow & Pierce', 'Placer County', 'Z:\\Cases\\Okafor')`,
    [],
  );

  await db.execute(`INSERT INTO case_contacts (case_id, contact_id, relationship, notes) VALUES ($1, $2, 'attorney', 'Lead attorney')`, [openCase, dana]);
  await db.execute(`INSERT INTO case_contacts (case_id, contact_id, relationship) VALUES ($1, $2, 'witness')`, [openCase, witness]);
  await db.execute(`INSERT INTO case_contacts (case_id, contact_id, relationship) VALUES ($1, $2, 'subject')`, [closedCase, gone]);

  await db.execute(`INSERT INTO tasks (case_id, title, notes, due_date, done_at) VALUES ($1, 'Call the process server', 'Ask about Friday', '2026-03-02', '2026-03-01T10:15')`, [openCase]);
  await db.execute(`INSERT INTO tasks (case_id, title) VALUES (NULL, 'Renew license')`, []);

  await db.execute(
    `INSERT INTO case_emails (case_id, file_name, subject, sender_name, sender_email, sent_at, is_intake) VALUES ($1, 'Request.msg', 'Subpoena request, urgent', 'Dana Whitfield', 'dwhitfield@marlowpierce.example', '2026-02-27T08:45', 1)`,
    [openCase],
  );

  const servedJob = await id(
    `INSERT INTO service_jobs (case_id, recipient_name, recipient_contact_id, documents, service_address, deadline, status,
       served_at, served_to, served_relationship, served_method, served_address, served_description, outcome_notes, fee_cents)
     VALUES ($1, 'Zoë Müller', $2, 'Deposition subpoena', '14 Elm St', '2026-03-10', 'served', '2026-03-05T18:20',
       'Zoë Müller', 'Self', 'personal', '14 Elm St', 'Female, about 40, red coat', 'Accepted at the door.', 12500)`,
    [openCase, witness],
  );
  await db.execute(`UPDATE service_jobs SET court_date = '2026-04-02' WHERE id = $1`, [servedJob]);
  await db.execute(
    `INSERT INTO service_job_fees (job_id, name, amount_cents, sort_order) VALUES ($1, 'Out of county', 2500, 1), ($1, 'Rush', 4000, 2)`,
    [servedJob],
  );
  const notServed = await id(
    `INSERT INTO service_jobs (case_id, recipient_name, recipient_contact_id, documents, service_address, deadline, status, outcome_notes, fee_cents)
     VALUES ($1, 'Pat Deleted', $2, 'Subpoena', '9 Oak Ave', '2026-03-12', 'not_served', 'Moved away; forwarding address unknown.', 0)`,
    [openCase, gone],
  );
  await db.execute(`INSERT INTO service_attempts (job_id, attempted_at, address, outcome, notes) VALUES ($1, '2026-03-04T17:50', '14 Elm St', 'no_answer', 'Lights off')`, [servedJob]);
  await db.execute(`INSERT INTO service_attempts (job_id, attempted_at, address, outcome, notes) VALUES ($1, '2026-03-05T18:20', '14 Elm St', 'served', '')`, [servedJob]);
  await db.execute(`INSERT INTO service_attempts (job_id, attempted_at, address, outcome, notes) VALUES ($1, '2026-03-06T09:00', '9 Oak Ave', 'not_at_address', 'New tenants')`, [notServed]);

  const session = await id(
    `INSERT INTO surveillance_sessions (case_id, session_date, started_at, ended_at, subject, location, investigator, conditions, summary)
     VALUES ($1, '2026-03-07', '2026-03-07T22:00', '2026-03-08T01:30', 'Brennan', 'Loading dock', 'R. Vance', 'Dry, dark', 'Truck left at 00:40.')`,
    [openCase],
  );
  await db.execute(`INSERT INTO surveillance_entries (session_id, occurred_at, observation, location) VALUES ($1, '2026-03-07T22:05', 'Arrived on site', 'Gate')`, [session]);
  await db.execute(`INSERT INTO surveillance_entries (session_id, occurred_at, observation, location) VALUES ($1, '2026-03-08T00:40', 'Truck left, plate ends 4821', 'Dock 3')`, [session]);

  const evidence = await id(
    `INSERT INTO evidence (case_id, kind, title, description, collected_at, location, source, surveillance_session_id, site_lighting, site_traffic, site_measurements)
     VALUES ($1, 'site_survey', 'Loading dock survey', 'Dock layout', '2026-03-07T21:30', 'Dock', 'On site', $2, 'Two floodlights', 'Light', 'Gate to dock 42 m')`,
    [openCase, session],
  );
  await db.execute(`INSERT INTO evidence_files (evidence_id, file_name) VALUES ($1, 'dock-north.jpg')`, [evidence]);

  // Invoices: a paid one, a voided one, a sent one and a draft.
  const paid = await id(
    `INSERT INTO invoices (case_id, number, issue_date, due_date, status, bill_to_contact_id, bill_to_name, total_cents, paid_at)
     VALUES ($1, 'INV-1001', '2026-02-28', '2026-03-30', 'paid', $2, 'Marlow & Pierce LLP', 30000, '2026-03-20')`,
    [openCase, firm],
  );
  const voided = await id(
    `INSERT INTO invoices (case_id, number, issue_date, status, bill_to_name, total_cents, voided_at, issued_text, notes)
     VALUES ($1, 'INV-1002', '2026-03-01', 'void', 'Marlow & Pierce LLP', 8000, '2026-03-02T09:00', 'INVOICE INV-1002\nTotal $80.00', 'Wrong client, reissued')`,
    [openCase],
  );
  const sent = await id(
    `INSERT INTO invoices (case_id, number, issue_date, status, bill_to_name, total_cents)
     VALUES ($1, 'INV-1003', '2026-03-31', 'sent', 'Marlow & Pierce LLP', 15000)`,
    [openCase],
  );
  const draft = await id(`INSERT INTO invoices (case_id, number, issue_date, status, bill_to_name) VALUES ($1, 'INV-1004', '2026-04-01', 'draft', 'Marlow & Pierce LLP')`, [openCase]);

  await db.execute(`INSERT INTO invoice_lines (invoice_id, description, amount_cents, sort_order) VALUES ($1, 'Courtesy discount', -2500, 1)`, [draft]);
  await db.execute(`INSERT INTO invoice_lines (invoice_id, description, amount_cents, sort_order) VALUES ($1, 'Rush fee', 5000, 0)`, [paid]);

  // Time: on, just inside and just outside a March range, on an invoice and not.
  const time = (caseId: number, day: string, minutes: number, desc: string, rate: number, invoice: number | null, billable = 1) =>
    db.execute(
      `INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, billable, invoice_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [caseId, day, minutes, desc, rate, billable, invoice],
    );
  await time(openCase, '2026-02-28', 60, 'Outside: February', 9500, paid);
  await time(openCase, '2026-03-01', 90, 'First day of March', 9500, voided);
  await time(openCase, '2026-03-15', 20, 'Mid month, "quoted", with comma', 9500, null);
  await time(openCase, '2026-03-31', 45, 'Last day of March', 9500, sent);
  await time(openCase, '2026-04-01', 30, 'Outside: April', 9500, draft);
  await time(closedCase, '2026-03-10', 120, 'Closed case work', 9000, null, 0);

  const expense = (caseId: number, day: string, desc: string, cents: number, invoice: number | null) =>
    db.execute(`INSERT INTO expenses (case_id, expense_date, description, amount_cents, billable, invoice_id) VALUES ($1, $2, $3, $4, 1, $5)`, [caseId, day, desc, cents, invoice]);
  await expense(openCase, '2026-02-28', 'Outside: records fee', 1999, null);
  await expense(openCase, '2026-03-01', 'Mileage', 4560, voided);
  await expense(openCase, '2026-03-31', 'Parking', 1250, sent);
  await expense(openCase, '2026-04-01', 'Outside: filing fee', 3000, draft);

  await db.execute(`UPDATE service_jobs SET invoice_id = $1 WHERE id = $2`, [paid, servedJob]);

  await db.execute(
    `INSERT INTO client_updates (case_id, sent_at, contact_id, recipient, method, summary, next_update_due) VALUES ($1, '2026-03-06T11:00', $2, 'Dana Whitfield', 'email', 'Served the witness.', '2026-03-13')`,
    [openCase, dana],
  );
  await db.execute(`INSERT INTO client_updates (case_id, sent_at, contact_id, recipient, method, summary) VALUES ($1, '2026-03-09T10:00', $2, 'Pat Deleted', 'phone', 'Left a message.')`, [closedCase, gone]);

  await db.execute(`INSERT INTO calendar_events (case_id, title, kind, event_date, start_time, end_time, location, notes) VALUES ($1, 'Hearing', 'court_date', '2026-04-15', '09:00', '10:30', 'Dept 12', 'Bring the proof')`, [openCase]);
  await db.execute(`INSERT INTO calendar_events (case_id, title, kind, event_date) VALUES (NULL, 'Dentist', 'event', '2026-03-12')`, []);

  // A contact deleted after use: the records that referred to it stay.
  await db.execute('DELETE FROM contacts WHERE id = $1', [gone]);

  return { openCase, closedCase, oldCase, invoices: { draft, sent, paid, voided } };
}
