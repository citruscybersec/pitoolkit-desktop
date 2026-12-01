-- Indexes for a practice with thousands of cases. They add no table and no
-- column: each lets a screen find its rows without reading a whole table,
-- or read them already in order. About 1% more file size; built once, in
-- well under a second even with 20,000 cases.

-- Billing: the newest invoices first.
CREATE INDEX invoices_issued ON invoices(issue_date, id);
-- An invoice's typed lines (the invoice screen, and draft totals on Billing).
CREATE INDEX invoice_lines_invoice ON invoice_lines(invoice_id);
-- Contacts in name order, ignoring case, as the list shows them.
CREATE INDEX contacts_name_nocase ON contacts(name COLLATE NOCASE, id);
-- The cases a contact is the client of; also clearing it when a contact is deleted.
CREATE INDEX cases_client ON cases(client_contact_id);
-- The people of an organization; also clearing it when an organization is deleted.
CREATE INDEX contacts_organisation ON contacts(organisation_id);
-- Today: open tasks, open cases' due dates and client updates due, by date.
CREATE INDEX tasks_open_due ON tasks(due_date) WHERE done_at IS NULL;
CREATE INDEX cases_open_due ON cases(due_date) WHERE status <> 'closed';
CREATE INDEX client_updates_next_due ON client_updates(next_update_due) WHERE next_update_due IS NOT NULL;
