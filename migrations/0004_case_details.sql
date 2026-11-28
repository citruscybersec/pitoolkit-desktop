-- More detail on a case. The original free-text `client` and `jurisdiction`
-- columns stay as they are; they are shown when the structured fields are empty.
ALTER TABLE cases ADD COLUMN case_type TEXT NOT NULL DEFAULT 'general';
ALTER TABLE cases ADD COLUMN status TEXT NOT NULL DEFAULT 'open';
ALTER TABLE cases ADD COLUMN client_contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL;
ALTER TABLE cases ADD COLUMN client_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN juris_state TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN juris_county TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN juris_court TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN court_case_number TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN due_date TEXT;
ALTER TABLE cases ADD COLUMN summary TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN closed_at TEXT;
-- case_type: general, subpoena_service, surveillance, background, other
-- status: open, on_hold, closed

CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- NULL for a task that belongs to no case.
    case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    -- Local date-time the task was completed; NULL while open.
    done_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tasks_case ON tasks(case_id);

-- Emails saved into a case, with the details read out of each message.
CREATE TABLE case_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    -- Name of the saved file inside the case folder.
    file_name TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '',
    sender_email TEXT NOT NULL DEFAULT '',
    -- Local date-time the email was sent, when the message records it.
    sent_at TEXT,
    is_intake INTEGER NOT NULL DEFAULT 0 CHECK (is_intake IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (case_id, file_name)
);
