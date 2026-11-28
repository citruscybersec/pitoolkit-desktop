-- A record of what the client was told, and when.
CREATE TABLE client_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    sent_at TEXT NOT NULL,
    contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
    recipient TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT 'email' CHECK (method IN
        ('email', 'phone', 'in_person', 'text', 'letter', 'other')),
    summary TEXT NOT NULL,
    -- When the next update is due, if one was promised.
    next_update_due TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX client_updates_case ON client_updates(case_id, sent_at);

-- Dates the PI adds by hand. Deadlines that live on other records (a task's
-- due date, a serve-by date) are read from those records, not copied here.
CREATE TABLE calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'court_date', 'deadline', 'reminder')),
    event_date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    done_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX calendar_events_date ON calendar_events(event_date);
