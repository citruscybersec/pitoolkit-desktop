-- Serving a subpoena or other papers on one person or organisation.
CREATE TABLE service_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    recipient_name TEXT NOT NULL,
    recipient_contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
    documents TEXT NOT NULL DEFAULT '',
    service_address TEXT NOT NULL DEFAULT '',
    -- Serve-by date.
    deadline TEXT,
    instructions TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'served', 'not_served', 'cancelled')),
    served_at TEXT,
    -- Who accepted the papers, and their relationship to the recipient.
    served_to TEXT NOT NULL DEFAULT '',
    served_relationship TEXT NOT NULL DEFAULT '',
    served_method TEXT NOT NULL DEFAULT '' CHECK (served_method IN
        ('', 'personal', 'substituted', 'posting', 'mail', 'other')),
    served_address TEXT NOT NULL DEFAULT '',
    -- Physical description of the person served.
    served_description TEXT NOT NULL DEFAULT '',
    outcome_notes TEXT NOT NULL DEFAULT '',
    -- Flat fee for this job.
    fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX service_jobs_case ON service_jobs(case_id);
CREATE INDEX service_jobs_invoice ON service_jobs(invoice_id);

CREATE TABLE service_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    attempted_at TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL DEFAULT 'no_answer' CHECK (outcome IN
        ('served', 'no_answer', 'not_at_address', 'refused', 'bad_address', 'other')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX service_attempts_job ON service_attempts(job_id, attempted_at);
