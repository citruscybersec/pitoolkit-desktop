-- What the investigator asked for after using the app: the kind of matter a
-- case is, the services provided on it, contact categories and a website,
-- a court date and extra fees on a service job, and more kinds of calendar
-- event. The lists of choices live in the code, not here, so a new choice
-- needs no migration: each column or table stores a short stable id, and the
-- screens show its label.

-- 1. Case type and services provided.
--
-- `cases.case_type` now says what kind of matter a case is (civil, criminal
-- defense, probate and so on; `not_set` when nobody has said). Its old values
-- named the work done, which is what "services provided" now records, several
-- per case. The old values move across: subpoena service, surveillance and
-- background become services, and every case's type becomes `not_set`,
-- because none of the old values says what kind of matter it is.
--
-- A records file edited outside the app may hold anything, so every
-- statement below takes the rows as it finds them and cannot fail on them:
-- an old type is matched whatever its case or surrounding spaces, an event
-- whose case is gone keeps its place with no case, a missing value gets the
-- column's default, and no row is left behind.
CREATE TABLE case_services (
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    -- The service's id, e.g. `service_of_process` (src/shared/cases.ts).
    service TEXT NOT NULL,
    PRIMARY KEY (case_id, service)
);
-- The cases list filtered by a service.
CREATE INDEX case_services_service ON case_services(service, case_id);

INSERT OR IGNORE INTO case_services (case_id, service)
SELECT id,
       CASE lower(trim(case_type))
           WHEN 'subpoena_service' THEN 'service_of_process'
           WHEN 'surveillance' THEN 'surveillance'
           WHEN 'background' THEN 'background_check'
       END
FROM cases
WHERE lower(trim(case_type)) IN ('subpoena_service', 'surveillance', 'background');

UPDATE cases SET case_type = 'not_set';

-- 2. Contact categories and a website.
CREATE TABLE contact_categories (
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    -- The category's id, e.g. `records_provider` (src/shared/contacts.ts).
    category TEXT NOT NULL,
    PRIMARY KEY (contact_id, category)
);
-- The contact list filtered by a category.
CREATE INDEX contact_categories_category ON contact_categories(category, contact_id);

-- As typed; the screens open only http and https addresses.
ALTER TABLE contacts ADD COLUMN website TEXT NOT NULL DEFAULT '';

-- 3. The date a service job's matter is to be heard in court, `YYYY-MM-DD`.
ALTER TABLE service_jobs ADD COLUMN court_date TEXT;
-- Today and the calendar: court dates in a range.
CREATE INDEX service_jobs_court_date ON service_jobs(court_date) WHERE court_date IS NOT NULL;

-- 4. Extra fees on a service job, such as out-of-county work. Each is its own
-- line on the invoice, under the job's fee, and goes on and off an invoice
-- with its job (`service_jobs.invoice_id`).
CREATE TABLE service_job_fees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    -- Whole cents.
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX service_job_fees_job ON service_job_fees(job_id, sort_order);

-- 5. More kinds of calendar event. The kind had a fixed list in a CHECK,
-- which SQLite cannot change in place, so the table is made again the way
-- SQLite documents (https://www.sqlite.org/lang_altertable.html, "Making
-- Other Kinds Of Table Schema Changes"), without the fixed list: the kinds
-- now live in src/features/calendar/logic.ts. Every row keeps its id, and
-- the id counter keeps its place, so an id once used is never given again.
-- No other table refers to this one; its one index is made again below.
CREATE TABLE calendar_events_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    -- The kind's id, e.g. `court_date` or `license_renewal`.
    kind TEXT NOT NULL DEFAULT 'event',
    event_date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    done_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- An event whose case no longer exists (only possible in a file edited
-- outside the app) is kept with no case, rather than stopping the update.
INSERT INTO calendar_events_new (id, case_id, title, kind, event_date, start_time, end_time, location, notes, done_at, created_at)
SELECT id,
       (SELECT c.id FROM cases c WHERE c.id = calendar_events.case_id),
       coalesce(title, ''),
       coalesce(kind, 'event'),
       coalesce(event_date, ''),
       start_time,
       end_time,
       coalesce(location, ''),
       coalesce(notes, ''),
       done_at,
       coalesce(created_at, datetime('now'))
FROM calendar_events;
-- The id counter keeps its place, and is never below an id in use. A file
-- with no counter row keeps none (SQLite then counts from the highest id);
-- a file with two keeps the higher.
DELETE FROM sqlite_sequence WHERE name = 'calendar_events_new';
INSERT INTO sqlite_sequence (name, seq)
SELECT 'calendar_events_new',
       max(coalesce(max(CAST(seq AS INTEGER)), 0), coalesce((SELECT max(id) FROM calendar_events_new), 0))
FROM sqlite_sequence
WHERE name = 'calendar_events'
HAVING count(*) > 0;
DROP TABLE calendar_events;
ALTER TABLE calendar_events_new RENAME TO calendar_events;
CREATE INDEX calendar_events_date ON calendar_events(event_date);
