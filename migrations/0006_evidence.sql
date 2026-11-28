CREATE TABLE evidence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN
        ('social_media', 'photo', 'video', 'document', 'site_survey', 'other')),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    collected_at TEXT,
    location TEXT NOT NULL DEFAULT '',
    -- Where it came from: a web address, an account name, or who provided it.
    source TEXT NOT NULL DEFAULT '',
    surveillance_session_id INTEGER REFERENCES surveillance_sessions(id) ON DELETE SET NULL,
    -- Used when kind = 'site_survey'.
    site_lighting TEXT NOT NULL DEFAULT '',
    site_traffic TEXT NOT NULL DEFAULT '',
    site_measurements TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX evidence_case ON evidence(case_id);

-- Files in the case folder that belong to an evidence item.
CREATE TABLE evidence_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    evidence_id INTEGER NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    UNIQUE (evidence_id, file_name)
);
