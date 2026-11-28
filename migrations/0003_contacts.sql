-- People and organisations: attorneys, law firms, subjects, witnesses.
CREATE TABLE contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'organisation')),
    name TEXT NOT NULL,
    -- For a person: the firm or organisation they belong to.
    organisation_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
    role TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    is_client INTEGER NOT NULL DEFAULT 0 CHECK (is_client IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contacts_name ON contacts(name);
CREATE INDEX contacts_email ON contacts(email);

-- Who is involved in a case, and how.
CREATE TABLE case_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    relationship TEXT NOT NULL DEFAULT 'other' CHECK (relationship IN
        ('client', 'attorney', 'paralegal', 'subject', 'witness', 'opposing_party', 'other')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (case_id, contact_id, relationship)
);
CREATE INDEX case_contacts_contact ON case_contacts(contact_id);
