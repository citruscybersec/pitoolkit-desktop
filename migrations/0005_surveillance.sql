CREATE TABLE surveillance_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    session_date TEXT NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    subject TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    investigator TEXT NOT NULL DEFAULT '',
    conditions TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX surveillance_sessions_case ON surveillance_sessions(case_id);

CREATE TABLE surveillance_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES surveillance_sessions(id) ON DELETE CASCADE,
    occurred_at TEXT NOT NULL,
    observation TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX surveillance_entries_session ON surveillance_entries(session_id, occurred_at);
