-- Money is whole cents. Durations are whole minutes.
CREATE TABLE invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
    number TEXT NOT NULL UNIQUE,
    issue_date TEXT NOT NULL,
    due_date TEXT,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'void')),
    bill_to_contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
    bill_to_name TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    -- Fixed when the invoice leaves draft. A draft's total is worked out from its items.
    total_cents INTEGER NOT NULL DEFAULT 0,
    paid_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX invoices_case ON invoices(case_id);

CREATE TABLE time_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    work_date TEXT NOT NULL,
    minutes INTEGER NOT NULL CHECK (minutes > 0),
    description TEXT NOT NULL DEFAULT '',
    -- Hourly rate at the time the work was recorded.
    rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (rate_cents >= 0),
    billable INTEGER NOT NULL DEFAULT 1 CHECK (billable IN (0, 1)),
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX time_entries_case ON time_entries(case_id);
CREATE INDEX time_entries_invoice ON time_entries(invoice_id);

CREATE TABLE expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    expense_date TEXT NOT NULL,
    description TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    billable INTEGER NOT NULL DEFAULT 1 CHECK (billable IN (0, 1)),
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX expenses_case ON expenses(case_id);
CREATE INDEX expenses_invoice ON expenses(invoice_id);

-- Extra lines typed straight onto an invoice (a discount, a one-off charge).
CREATE TABLE invoice_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    -- May be negative for a discount.
    amount_cents INTEGER NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);
