// Writes a large records file of made-up data, for measuring how the app
// copes with a big practice:
//
//   npm run records:large -- --cases 3000 --out <file> [--seed 42] [--level 11]
//
// The file is made as the installed app makes one (the desktop shell's
// migrations, recorded in _sqlx_migrations as the SQL plugin records them,
// read through src/test/desktopMigrations.ts as scripts/make-records-fixture.mjs
// does), then filled with plain INSERTs through Node's built-in SQLite. Every
// table gets rows in a skewed, believable proportion to the number of cases:
// most cases small, a few very large (one case with thousands of files and
// time entries, one attorney on hundreds of cases), open, on-hold and closed
// cases, dates spread over the years up to today, long notes on some rows.
// Every name is made up; every address is at example.com. The same seed and
// size always give the same rows.
//
// Sizes agreed for measuring: 300 cases (a busy year), 3000 (ten years),
// 20000 (to find where it breaks). Generated files are large: never commit
// one.
//
// `--files <folder>` also writes the busiest case's folder (thousands of
// small files) under that folder, for timing the Files tab's listing.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '..', '..');

// ---------------------------------------------------------------------------
// Deterministic random numbers.

/** A small seeded generator (mulberry32): the same seed always gives the same sequence. */
export function seeded(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[Math.floor(next() * list.length)];
  const chance = (p) => next() < p;
  /** A skewed count with about this mean: most small, a few large (log-normal). */
  const skewed = (mean, spread = 0.9) => {
    if (mean <= 0) return 0;
    const u1 = Math.max(next(), 1e-12);
    const u2 = next();
    const normal = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(0, Math.round(Math.exp(Math.log(mean) - (spread * spread) / 2 + spread * normal)));
  };
  return { next, int, pick, chance, skewed };
}

// ---------------------------------------------------------------------------
// Made-up words.

const FIRST = ['Avery', 'Blake', 'Casey', 'Dana', 'Elliot', 'Frankie', 'Gale', 'Harper', 'Indra', 'Jules', 'Kendall', 'Logan', 'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sasha', 'Tatum', 'Umar', 'Vesna', 'Wren', 'Xavi', 'Yara', 'Zeno', 'Marta', 'Ibrahim', 'Lucia', 'Tomasz', 'Aiko', 'Femi', 'Rosalind', 'Henrik', 'Priya', 'Mateo', 'Ingrid', 'Desmond', 'Leilani', 'Oskar'];
const LAST = ['Achterberg', 'Brightwater', 'Castellan', 'Dunmore', 'Eskildsen', 'Fairbrook', 'Galloway', 'Hollins', 'Ivanko', 'Jarrow', 'Kesterton', 'Lindqvist', 'Marchetti', 'Northcott', 'Okonkwo', 'Pemberton', 'Quarry', 'Rasmussen', 'Stanhope', 'Thornbury', 'Underhill', 'Valverde', 'Whitlock', 'Yardley', 'Zielinski', 'Abernathy', 'Brannigan', 'Corvino', 'Delacroix', 'Ellsworth', 'Faraday', 'Grimsby', 'Halvorsen', 'Inglewood', 'Kowalczyk', 'Larkspur', 'Montague', 'Nakamura', 'Oyelaran', 'Penhaligon'];
const FIRM_WORDS = ['Marlow', 'Pierce', 'Ashdown', 'Keane', 'Holloway', 'Briar', 'Sutter', 'Calder', 'Wexford', 'Ravel', 'Ostrander', 'Tamsin', 'Garrick', 'Linden', 'Merriweather', 'Quill'];
const FIRM_KINDS = ['LLP', 'Law Group', '& Associates', 'Legal', 'Insurance', 'Mutual', 'Claims Services', 'Logistics', 'Property Management', 'Holdings'];
const STREETS = ['Orchard Lane', 'Fair Oaks Blvd', 'Industrial Way', 'Juniper Court', 'Harbor Street', 'Mill Road', 'Cedar Avenue', 'Ridgeview Drive', 'Willow Bend', 'Station Road'];
const TOWNS = ['Elk Grove, CA 95624', 'Sacramento, CA 95815', 'Folsom, CA 95630', 'Davis, CA 95616', 'Roseville, CA 95678', 'Lodi, CA 95240'];
const MATTERS = ['injury claim', 'workers comp claim', 'custody matter', 'fraud inquiry', 'background check', 'records subpoena', 'witness locate', 'asset search', 'surveillance', 'insurance claim', 'employment dispute', 'skip trace'];
const OBSERVATIONS = [
  'Subject left the residence and walked to a grey sedan.',
  'Subject carried several grocery bags from the car to the house without difficulty.',
  'No movement observed at the residence.',
  'Subject drove to a hardware store and loaded lumber into the truck bed.',
  'Subject returned home and went inside.',
  'Lights on in the front room; curtains drawn.',
  'Subject mowed the front lawn for about twenty minutes.',
  'Subject met an unknown man at the end of the driveway and talked for five minutes.',
];
const TASKS = ['Confirm the service address', 'Write the surveillance report', 'Call the client back', 'Request the court file', 'Run a database search', 'Send the invoice', 'Pull the property records', 'Interview the neighbour', 'Check social media accounts', 'Prepare the affidavit'];
const EXPENSES = ['Mileage', 'Parking', 'Court copy fees', 'Database search fee', 'Postage', 'Meals on surveillance', 'Tolls'];

/** A paragraph-long note, `size` characters or so, built from plain sentences. */
function longText(rng, size) {
  const parts = [];
  let length = 0;
  while (length < size) {
    const sentence = `${rng.pick(OBSERVATIONS)} ${rng.pick(TASKS)} was discussed with ${rng.pick(FIRST)} ${rng.pick(LAST)}.`;
    parts.push(sentence);
    length += sentence.length + 1;
  }
  return parts.join(' ');
}

const pad = (n, width = 2) => String(n).padStart(width, '0');

/** `YYYY-MM-DD` for a day number (days since 1970-01-01, UTC). */
const isoDay = (day) => new Date(day * 86_400_000).toISOString().slice(0, 10);
const dayOf = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

// ---------------------------------------------------------------------------
// The rows.

/** The newest schema level the generator knows how to fill. */
export const NEWEST_LEVEL = 12;

/**
 * Fills `db` (a node:sqlite DatabaseSync at schema level `level`, the newest
 * by default) with a practice of `cases` cases. Returns facts about what it
 * made: the busiest case, the most-linked contact, row counts.
 *
 * At level 11 (version 0.3) it writes what that version wrote: the old case
 * types and none of the later tables or columns, so the upgrade can be tried
 * on a large practice. The same seed gives the same rows at level 11 as it
 * always has; what level 12 adds draws its numbers after them.
 */
export function fillPractice(db, { cases: caseCount, seed = 42, today = '2026-11-29', appVersion = '', busyScale = 1, level = NEWEST_LEVEL }) {
  if (level !== 11 && level !== NEWEST_LEVEL) throw new Error(`The generator fills schema level 11 or ${NEWEST_LEVEL}, not ${level}.`);
  const rng = seeded(seed);
  // Numbers for what level 12 adds come from their own sequence, so level 11 stays as it was.
  const extra = seeded(seed + 1);
  const newer = level >= 12;
  /** The busiest case's counts, scaled down for a small test practice. */
  const big = (n) => Math.max(1, Math.round(n * busyScale));
  const todayDay = dayOf(today);
  const years = Math.min(20, Math.max(1, Math.round(caseCount / 300)));
  const firstDay = todayDay - years * 365;

  const insert = (sql) => {
    const statement = db.prepare(sql);
    return (...params) => Number(statement.run(...params).lastInsertRowid);
  };

  const addContact = insert(
    'INSERT INTO contacts (kind, name, organisation_id, role, email, phone, address, notes, is_client, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const addCase = insert(
    `INSERT INTO cases (title, client, jurisdiction, folder_path, created_at, case_type, status, client_contact_id, client_reference,
       juris_state, juris_county, juris_court, court_case_number, due_date, summary, closed_at)
     VALUES (?, '', '', ?, ?, ?, ?, ?, ?, 'California', ?, ?, ?, ?, ?, ?)`,
  );
  const addLink = insert('INSERT OR IGNORE INTO case_contacts (case_id, contact_id, relationship, notes, created_at) VALUES (?, ?, ?, ?, ?)');
  const addTask = insert('INSERT INTO tasks (case_id, title, notes, due_date, done_at, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const addEmail = insert(
    'INSERT INTO case_emails (case_id, file_name, subject, sender_name, sender_email, sent_at, is_intake, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const addSession = insert(
    `INSERT INTO surveillance_sessions (case_id, session_date, started_at, ended_at, subject, location, investigator, conditions, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addEntry = insert('INSERT INTO surveillance_entries (session_id, occurred_at, observation, location, created_at) VALUES (?, ?, ?, ?, ?)');
  const addEvidence = insert(
    `INSERT INTO evidence (case_id, kind, title, description, collected_at, location, source, surveillance_session_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addEvidenceFile = insert('INSERT OR IGNORE INTO evidence_files (evidence_id, file_name) VALUES (?, ?)');
  const addInvoice = insert(
    `INSERT INTO invoices (case_id, number, issue_date, due_date, status, bill_to_contact_id, bill_to_name, notes, total_cents, paid_at, created_at, issued_text, voided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addTime = insert(
    'INSERT INTO time_entries (case_id, work_date, minutes, description, rate_cents, billable, invoice_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const addExpense = insert(
    'INSERT INTO expenses (case_id, expense_date, description, amount_cents, billable, invoice_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const addLine = insert('INSERT INTO invoice_lines (invoice_id, description, amount_cents, sort_order) VALUES (?, ?, ?, ?)');
  const addJob = insert(
    `INSERT INTO service_jobs (case_id, recipient_name, recipient_contact_id, documents, service_address, deadline, instructions, status,
       served_at, served_to, served_relationship, served_method, served_address, served_description, outcome_notes, fee_cents, invoice_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addAttempt = insert('INSERT INTO service_attempts (job_id, attempted_at, address, outcome, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const addUpdate = insert(
    'INSERT INTO client_updates (case_id, sent_at, contact_id, recipient, method, summary, next_update_due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const addEvent = insert(
    'INSERT INTO calendar_events (case_id, title, kind, event_date, start_time, end_time, location, notes, done_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const setSetting = insert('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  const addService = newer ? insert('INSERT OR IGNORE INTO case_services (case_id, service) VALUES (?, ?)') : null;
  const addCategory = newer ? insert('INSERT OR IGNORE INTO contact_categories (contact_id, category) VALUES (?, ?)') : null;
  const setWebsite = newer ? db.prepare('UPDATE contacts SET website = ? WHERE id = ?') : null;
  const setCourtDate = newer ? db.prepare('UPDATE service_jobs SET court_date = ? WHERE id = ?') : null;
  const addJobFee = newer ? insert('INSERT INTO service_job_fees (job_id, name, amount_cents, sort_order, created_at) VALUES (?, ?, ?, ?, ?)') : null;

  const personName = () => `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
  const emailFor = (name, n) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}${n}@example.com`;
  const phone = () => `(916) 555-${pad(rng.int(100, 199), 4)}`;
  const address = () => `${rng.int(10, 9999)} ${rng.pick(STREETS)}, ${rng.pick(TOWNS)}`;
  const stamp = (day, minutes = rng.int(7 * 60, 19 * 60)) => `${isoDay(day)} ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
  const local = (day, minutes = rng.int(7 * 60, 19 * 60)) => `${isoDay(day)}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

  // Organisations: law firms, insurers, companies. A few take most of the work.
  const orgCount = Math.max(12, Math.round(caseCount * 0.08));
  const orgs = [];
  for (let n = 0; n < orgCount; n += 1) {
    const name = `${rng.pick(FIRM_WORDS)} ${rng.pick(FIRM_WORDS)} ${rng.pick(FIRM_KINDS)} ${n + 1}`;
    const day = firstDay + Math.floor((n / orgCount) * (todayDay - firstDay) * 0.9);
    const org = addContact('organisation', name, null, '', emailFor(name, n), phone(), address(), rng.chance(0.1) ? longText(rng, 600) : '', rng.chance(0.6) ? 1 : 0, stamp(day), stamp(day));
    orgs.push(org);
    if (newer) {
      if (extra.chance(0.6)) setWebsite.run(`https://www.${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.example.com`, org);
      if (extra.chance(0.4)) addCategory(org, extra.pick(['vendor', 'subcontractor', 'database_provider', 'records_provider', 'records_provider', 'law_enforcement', 'court']));
      if (extra.chance(0.1)) addCategory(org, extra.pick(['vendor', 'records_provider']));
    }
  }
  // People: attorneys and paralegals at the firms; subjects and witnesses come with each case.
  const attorneys = [];
  for (let n = 0; n < Math.max(10, Math.round(caseCount * 0.12)); n += 1) {
    const name = personName();
    const org = orgs[Math.min(orgs.length - 1, rng.skewed(4, 1.4))];
    const role = rng.chance(0.75) ? 'Attorney' : 'Paralegal';
    attorneys.push({ id: addContact('person', name, org, role, emailFor(name, n), phone(), '', rng.chance(0.05) ? longText(rng, 1500) : '', rng.chance(0.3) ? 1 : 0, stamp(firstDay), stamp(firstDay)), role });
  }
  // The most-linked contact: one attorney on a great many cases.
  const busyAttorneyName = 'Rosalind Merriweather';
  const busyAttorney = addContact('person', busyAttorneyName, orgs[0], 'Attorney', 'rosalind.merriweather@example.com', phone(), '', longText(rng, 2000), 1, stamp(firstDay), stamp(firstDay));
  const busyAttorneyTarget = Math.min(400, Math.round(caseCount * 0.4));
  const busyAttorneyEvery = Math.max(1, Math.floor(caseCount / busyAttorneyTarget));
  // One client organisation sends a quarter of the work.
  const bigClient = orgs[0];

  // The busiest case: in the middle of the years, still open.
  const busyCaseIndex = Math.floor(caseCount * 0.55);
  let busyCaseId = 0;
  let invoiceNumber = 1001;
  let attemptsMade = 0;

  for (let index = 0; index < caseCount; index += 1) {
    const busy = index === busyCaseIndex;
    const createdDay = firstDay + Math.floor(((index + rng.next()) / caseCount) * (todayDay - firstDay));
    const age = todayDay - createdDay;
    let status;
    if (busy) status = 'open';
    else if (age < 120) status = rng.chance(0.8) ? 'open' : rng.chance(0.5) ? 'on_hold' : 'closed';
    else status = rng.chance(0.96) ? 'closed' : rng.chance(0.5) ? 'on_hold' : 'open';
    // The kind of work, which decides what the case holds. At level 11 it is
    // the case type; from level 12 it is a service provided, and the case
    // type is the kind of matter.
    const work = busy ? 'surveillance' : rng.pick(['general', 'subpoena_service', 'subpoena_service', 'surveillance', 'surveillance', 'background', 'other']);
    const caseType = !newer
      ? work
      : extra.chance(0.15)
        ? 'not_set'
        : extra.pick(['civil', 'civil', 'civil', 'insurance_defense', 'insurance_defense', 'criminal_defense', 'domestic', 'domestic', 'juvenile', 'probate', 'missing_person', 'other']);
    const clientId = rng.chance(0.25) ? bigClient : rng.chance(0.85) ? orgs[Math.min(orgs.length - 1, rng.skewed(6, 1.5))] : null;
    const subjectName = personName();
    const title = busy ? `Northcott Logistics fraud inquiry` : `${subjectName.split(' ')[1]} ${rng.pick(MATTERS)} ${index + 1}`;
    const year = isoDay(createdDay).slice(0, 4);
    const folder = `Z:\\Cases\\${year}\\${title}`;
    const closeDay = Math.min(todayDay, createdDay + rng.int(10, 200));
    const summary = busy ? longText(rng, 6000) : rng.chance(0.04) ? longText(rng, rng.int(2000, 6000)) : rng.chance(0.6) ? longText(rng, rng.int(80, 400)) : '';
    const caseId = addCase(
      title,
      folder,
      stamp(createdDay),
      caseType,
      status,
      clientId,
      rng.chance(0.6) ? `CL-${year}-${pad(index % 1000, 3)}` : '',
      rng.pick(['Sacramento', 'Placer', 'Yolo', 'El Dorado']),
      rng.chance(0.3) ? 'Superior Court' : '',
      rng.chance(0.4) ? `${year.slice(2)}CV${pad(rng.int(1, 99999), 5)}` : '',
      rng.chance(0.5) ? isoDay(createdDay + rng.int(14, 90)) : null,
      summary,
      status === 'closed' ? local(closeDay) : null,
    );
    if (busy) busyCaseId = caseId;
    if (newer) {
      const service = { subpoena_service: 'service_of_process', surveillance: 'surveillance', background: 'background_check' }[work];
      if (service) addService(caseId, service);
      if (work === 'subpoena_service' && extra.chance(0.5)) addService(caseId, 'locate');
      if (extra.chance(0.25)) addService(caseId, extra.pick(['interviews', 'records_retrieval', 'locate', 'other']));
    }
    const lastDay = status === 'closed' ? closeDay : todayDay;
    const span = Math.max(1, lastDay - createdDay);
    const dayIn = () => createdDay + rng.int(0, span);
    const scale = busy ? 0 : 1;

    // People on the case.
    const subject = addContact('person', subjectName, null, '', rng.chance(0.3) ? emailFor(subjectName, caseId) : '', rng.chance(0.4) ? phone() : '', address(), rng.chance(0.05) ? longText(rng, 1200) : '', 0, stamp(createdDay), stamp(createdDay));
    if (newer) addCategory(subject, 'subject');
    addLink(caseId, subject, 'subject', '', stamp(createdDay));
    const caseContacts = [subject];
    if (index % busyAttorneyEvery === 0 && busyAttorneyTarget > 0) {
      addLink(caseId, busyAttorney, 'attorney', '', stamp(createdDay));
      caseContacts.push(busyAttorney);
    } else if (rng.chance(0.85)) {
      const attorney = attorneys[Math.min(attorneys.length - 1, rng.skewed(8, 1.4))];
      addLink(caseId, attorney.id, attorney.role === 'Attorney' ? 'attorney' : 'paralegal', '', stamp(createdDay));
      caseContacts.push(attorney.id);
    }
    if (clientId !== null && rng.chance(0.5)) addLink(caseId, clientId, 'client', '', stamp(createdDay));
    const witnesses = busy ? big(40) : rng.skewed(0.8, 1.2);
    for (let w = 0; w < witnesses; w += 1) {
      const name = personName();
      const witness = addContact('person', name, null, '', rng.chance(0.3) ? emailFor(name, caseId * 100 + w) : '', phone(), rng.chance(0.5) ? address() : '', '', 0, stamp(createdDay), stamp(createdDay));
      addLink(caseId, witness, rng.chance(0.8) ? 'witness' : rng.pick(['opposing_party', 'other']), rng.chance(0.2) ? 'Saw the incident.' : '', stamp(createdDay));
    }

    // Tasks.
    const taskCount = busy ? big(300) : rng.skewed(4);
    for (let t = 0; t < taskCount; t += 1) {
      const due = rng.chance(0.7) ? dayIn() + rng.int(0, 20) : null;
      const done = status === 'closed' || (due !== null && due < todayDay - 7 && rng.chance(0.9)) || rng.chance(0.3);
      addTask(caseId, rng.pick(TASKS), rng.chance(0.2) ? longText(rng, 200) : '', due === null ? null : isoDay(due), done ? local(Math.min(todayDay, due ?? dayIn())) : null, stamp(dayIn()));
    }

    // Emails saved into the case.
    const emailCount = busy ? big(1500) : rng.skewed(5);
    for (let e = 0; e < emailCount; e += 1) {
      const name = personName();
      const sent = dayIn();
      addEmail(caseId, `${isoDay(sent)} ${rng.pick(TASKS)} ${e + 1}.msg`, `${rng.pick(TASKS)} (${title})`, name, emailFor(name, 1), local(sent), e === 0 ? 1 : 0, stamp(sent));
    }

    // Surveillance.
    const sessionIds = [];
    if (work === 'surveillance') {
      const sessions = busy ? big(60) : rng.skewed(3);
      for (let s = 0; s < sessions; s += 1) {
        const day = dayIn();
        const start = rng.int(5 * 60, 10 * 60);
        const sessionId = addSession(caseId, isoDay(day), local(day, start), local(day, start + rng.int(120, 600)), subjectName, address(), 'Robin Achterberg', rng.pick(['Clear, cold', 'Overcast', 'Light rain', 'Hot, sunny']), rng.chance(0.3) ? longText(rng, 800) : rng.pick(OBSERVATIONS), stamp(day));
        sessionIds.push(sessionId);
        const entries = busy ? big(50) : rng.skewed(20, 0.7);
        for (let n = 0; n < entries; n += 1) {
          const at = start + Math.floor((n / Math.max(1, entries)) * 480);
          addEntry(sessionId, local(day, Math.min(at, 23 * 60 + 59)), rng.chance(0.05) ? longText(rng, 600) : rng.pick(OBSERVATIONS), rng.chance(0.5) ? 'Front of the residence' : '', stamp(day));
        }
      }
    }

    // Evidence and its files.
    const evidenceCount = busy ? big(1000) : rng.skewed(3);
    for (let e = 0; e < evidenceCount; e += 1) {
      const kind = rng.pick(['social_media', 'photo', 'photo', 'video', 'document', 'site_survey', 'other']);
      const day = dayIn();
      const evidenceId = addEvidence(caseId, kind, `${kind === 'photo' ? 'Photos' : kind === 'video' ? 'Video' : 'Item'} ${e + 1}`, rng.chance(0.3) ? longText(rng, 300) : '', local(day), rng.chance(0.5) ? address() : '', kind === 'social_media' ? 'https://social.example.com/account' : '', sessionIds.length > 0 && rng.chance(0.5) ? rng.pick(sessionIds) : null, stamp(day));
      const files = busy ? (e % 2 === 0 ? 4 : 3) : rng.skewed(2.5);
      for (let f = 0; f < files; f += 1) addEvidenceFile(evidenceId, `Evidence\\Item ${e + 1}\\IMG_${pad(f + 1, 4)}.jpg`);
    }

    // Service of papers.
    const jobIds = [];
    if (work === 'subpoena_service' || rng.chance(0.05)) {
      const jobs = rng.skewed(2, 0.7) || 1;
      for (let j = 0; j < jobs; j += 1) {
        const day = dayIn();
        const served = status === 'closed' ? rng.chance(0.85) : rng.chance(0.4);
        const jobStatus = served ? 'served' : status === 'closed' ? rng.pick(['not_served', 'cancelled']) : 'open';
        const recipient = rng.chance(0.5) ? subjectName : personName();
        const where = address();
        const jobId = addJob(caseId, recipient, recipient === subjectName ? subject : null, 'Deposition subpoena', where, isoDay(day + rng.int(5, 30)), rng.chance(0.2) ? 'Serve after 6 pm.' : '', jobStatus, served ? local(day + 3) : null, served ? recipient : '', served ? 'self' : '', served ? 'personal' : '', served ? where : '', served ? 'Man, about 40, dark jacket' : '', '', 7500, null, stamp(day));
        jobIds.push(jobId);
        if (newer) {
          if (extra.chance(0.5)) setCourtDate.run(isoDay(day + extra.int(20, 60)), jobId);
          if (extra.chance(0.3)) addJobFee(jobId, 'Out of county', 2500, 1, stamp(day));
          if (extra.chance(0.15)) addJobFee(jobId, extra.pick(['Rush', 'Additional address']), extra.pick([2000, 3500, 5000]), 2, stamp(day));
        }
        const attempts = rng.skewed(2.5, 0.6) || 1;
        for (let a = 0; a < attempts; a += 1) {
          addAttempt(jobId, local(day + a), where, served && a === attempts - 1 ? 'served' : rng.pick(['no_answer', 'not_at_address', 'refused', 'other']), rng.chance(0.3) ? 'Car in the driveway, no answer.' : '', stamp(day + a));
          attemptsMade += 1;
        }
      }
    }

    // Time and expenses.
    const rate = rng.pick([7500, 8500, 9000, 9500, 11000]);
    const timeCount = busy ? big(2000) : rng.skewed(12);
    const timeIds = [];
    let timeCents = 0;
    for (let t = 0; t < timeCount; t += 1) {
      const minutes = rng.pick([15, 30, 45, 60, 90, 120, 240, 480]);
      const billable = rng.chance(0.9) ? 1 : 0;
      timeIds.push({ id: addTime(caseId, isoDay(dayIn()), minutes, rng.pick(TASKS), rate, billable, null, stamp(dayIn())), billable });
      if (billable) timeCents += Math.round((minutes * rate) / 60);
    }
    const expenseCount = busy ? big(300) : rng.skewed(3);
    const expenseIds = [];
    let expenseCents = 0;
    for (let x = 0; x < expenseCount; x += 1) {
      const amount = rng.int(300, 25000);
      const billable = rng.chance(0.85) ? 1 : 0;
      expenseIds.push({ id: addExpense(caseId, isoDay(dayIn()), rng.pick(EXPENSES), amount, billable, null, stamp(dayIn())), billable });
      if (billable) expenseCents += amount;
    }

    // Invoices: most closed cases billed once, a few twice; open cases may have a draft.
    const invoiceCount = busy ? big(40) : timeCount + expenseCount === 0 ? 0 : status === 'closed' ? (rng.chance(0.15) ? 2 : 1) : rng.chance(0.4) ? 1 : 0;
    for (let v = 0; v < invoiceCount; v += 1) {
      const issueDay = status === 'closed' ? Math.min(todayDay, closeDay + rng.int(1, 10)) : dayIn();
      const invoiceStatus = status === 'closed' ? (rng.chance(0.9) ? 'paid' : rng.chance(0.5) ? 'sent' : 'void') : v === invoiceCount - 1 ? 'draft' : 'sent';
      const total = Math.round((timeCents + expenseCents) / invoiceCount);
      const number = `INV-${invoiceNumber++}`;
      const billTo = clientId ?? busyAttorney;
      const invoiceId = addInvoice(
        caseId,
        number,
        isoDay(issueDay),
        isoDay(issueDay + 30),
        invoiceStatus,
        billTo,
        'Bill to',
        rng.chance(0.1) ? 'Thank you for your business.' : '',
        invoiceStatus === 'draft' ? 0 : total,
        invoiceStatus === 'paid' ? isoDay(issueDay + rng.int(5, 60)) : null,
        stamp(issueDay),
        invoiceStatus === 'draft' ? '' : `Invoice ${number}\nFernhill Investigations\n${longText(rng, 600)}\nTotal: ${total}`,
        invoiceStatus === 'void' ? local(issueDay + 2) : null,
      );
      // This invoice takes its share of the billable work.
      const share = (list) => list.filter((_, n) => n % invoiceCount === v && invoiceStatus !== 'void');
      for (const entry of share(timeIds)) if (entry.billable) db.prepare('UPDATE time_entries SET invoice_id = ? WHERE id = ?').run(invoiceId, entry.id);
      for (const entry of share(expenseIds)) if (entry.billable) db.prepare('UPDATE expenses SET invoice_id = ? WHERE id = ?').run(invoiceId, entry.id);
      if (v === 0 && invoiceStatus !== 'void') for (const jobId of jobIds) db.prepare('UPDATE service_jobs SET invoice_id = ? WHERE id = ?').run(invoiceId, jobId);
      const lines = rng.chance(0.3) ? rng.int(1, 3) : 0;
      for (let l = 0; l < lines; l += 1) addLine(invoiceId, rng.pick(['Rush fee', 'Discount', 'Report preparation']), rng.chance(0.2) ? -rng.int(500, 5000) : rng.int(1000, 15000), l + 1);
    }

    // Client updates.
    const updates = busy ? big(200) : rng.skewed(3);
    for (let u = 0; u < updates; u += 1) {
      const day = dayIn();
      addUpdate(caseId, local(day), caseContacts[caseContacts.length - 1], 'Client', rng.pick(['email', 'phone', 'email', 'letter']), rng.chance(0.1) ? longText(rng, 1000) : rng.pick(OBSERVATIONS), u === updates - 1 && status !== 'closed' ? isoDay(todayDay + rng.int(-5, 14)) : null, stamp(day));
    }

    // Dates on the calendar.
    const events = busy ? big(80) : rng.skewed(0.9);
    for (let e = 0; e < events; e += 1) {
      const day = dayIn() + rng.int(0, 30) * scale;
      const kind = rng.pick(['event', 'court_date', 'deadline', 'reminder']);
      addEvent(caseId, rng.pick(['Deposition', 'Hearing', 'Report due', 'Meet the client']), newer && kind === 'event' && extra.chance(0.5) ? 'meeting' : kind, isoDay(day), rng.chance(0.6) ? '09:00' : null, null, rng.chance(0.4) ? address() : '', '', day < todayDay && rng.chance(0.7) ? local(day) : null, stamp(createdDay));
    }
  }

  // Tasks and dates that belong to no case.
  for (let n = 0; n < years * 30; n += 1) {
    const day = firstDay + rng.int(0, todayDay - firstDay + 30);
    addTask(null, rng.pick(['Renew the licence', 'Pay the insurance', 'Order business cards', 'Service the camera']), '', isoDay(day), day < todayDay ? local(day) : null, stamp(Math.min(day, todayDay)));
    if (n % 3 === 0) addEvent(null, 'Insurance renewal', 'reminder', isoDay(day), null, null, '', 'Call the broker.', null, stamp(Math.min(day, todayDay)));
    if (newer && n % 10 === 0) addEvent(null, 'Continuing education class', 'training', isoDay(day), '18:00', '21:00', '', '', null, stamp(Math.min(day, todayDay)));
  }
  if (newer) {
    // A meeting on the busiest case in the week before last, so a practice of any size has a case's date in that week, as one in use does.
    addEvent(busyCaseId, 'Meet the client', 'meeting', isoDay(todayDay - 12), '10:00', '11:00', '', '', null, stamp(todayDay - 30));
    for (let year = Number(today.slice(0, 4)) - years + 1; year <= Number(today.slice(0, 4)) + 1; year += 1) {
      const day = `${year}-03-31`;
      addEvent(null, 'PI license renewal', 'license_renewal', day, null, null, '', '', day < today ? `${year}-03-20T10:00` : null, stamp(Math.min(dayOf(day), todayDay)));
    }
  }

  for (const [key, value] of [
    ['business_name', 'Fernhill Investigations'],
    ['investigator_name', 'Robin Achterberg'],
    ['business_email', 'robin@fernhill.example.com'],
    ['business_phone', '(916) 555-0100'],
    ['business_address', '12 Station Road, Sacramento, CA 95815'],
    ['license_number', 'PI 000000'],
    ['default_hourly_rate_cents', '9000'],
    ['default_service_fee_cents', '7500'],
    ['invoice_prefix', 'INV-'],
    ['invoice_next_number', String(invoiceNumber)],
    ['default_parent_folder', 'Z:\\Cases'],
    ['backup_folder', 'Z:\\Backups'],
    ['first_start', 'finished'],
    ['check_updates_at_start', '0'],
    // "What's new" has been seen for this version, as on a computer in use.
    ['whatsnew_last_seen_version', appVersion],
    ...(newer
      ? [['service_extra_fees', JSON.stringify([{ name: 'Out of county', amountCents: 2500 }, { name: 'Rush', amountCents: 3500 }])]]
      : []),
  ]) {
    setSetting(key, value);
  }

  const busiestFiles = db.prepare(
    `SELECT (SELECT count(*) FROM case_emails WHERE case_id = ?) + (SELECT count(*) FROM evidence_files f JOIN evidence e ON e.id = f.evidence_id WHERE e.case_id = ?) AS n`,
  ).get(busyCaseId, busyCaseId).n;
  return { busyCaseId, busyCaseTitle: 'Northcott Logistics fraud inquiry', busyContactId: busyAttorney, busyContactName: busyAttorneyName, busiestCaseFileRecords: busiestFiles, serviceAttempts: attemptsMade, years };
}

/** Rows in every table, `_sqlx_migrations` left out. */
export function countRows(db) {
  const counts = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations' ORDER BY name").all()) {
    counts[name] = db.prepare(`SELECT count(*) AS n FROM "${name}"`).get().n;
  }
  return counts;
}

/** A new database at `path` with the desktop shell's migrations up to `level` (every one by default), recorded as sqlx records them. */
export async function createAppDatabase(root, path, level = Infinity) {
  const { DatabaseSync } = await import('node:sqlite');
  // The migration list is TypeScript that uses Vite's import.meta.glob, so it
  // is loaded through Vite, as the tests load it. Nothing is served.
  const { createServer } = await import('vite');
  const server = await createServer({
    root,
    mode: 'test',
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  let migrations;
  let table;
  try {
    const desktop = await server.ssrLoadModule('/src/test/desktopMigrations.ts');
    ({ SQLX_MIGRATIONS_TABLE: table } = await server.ssrLoadModule('/src/test/records.ts'));
    migrations = [];
    for (const migration of desktop.desktopMigrations()) {
      migrations.push({ ...migration, checksum: await desktop.sqlxChecksum(migration.sql) });
    }
  } finally {
    await server.close();
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(table);
  const record = db.prepare('INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) VALUES (?, ?, TRUE, ?, ?)');
  for (const migration of migrations.filter((m) => m.version <= level)) {
    db.exec(migration.sql);
    record.run(migration.version, migration.description, migration.checksum, 1_000_000 + migration.version * 37_000);
  }
  return db;
}

/** Writes the busiest case's folder: one small file per file record, in the subfolders the records name. */
function writeCaseFolder(db, busyCaseId, folder) {
  const names = [
    ...db.prepare('SELECT file_name AS name FROM case_emails WHERE case_id = ?').all(busyCaseId),
    ...db.prepare('SELECT f.file_name AS name FROM evidence_files f JOIN evidence e ON e.id = f.evidence_id WHERE e.case_id = ?').all(busyCaseId),
  ].map((row) => row.name.replace(/\\/g, '/'));
  for (const name of names) {
    const path = join(folder, name);
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, 'made-up file\n');
  }
  return names.length;
}

async function main(args) {
  const value = (flag, fallback) => {
    const at = args.indexOf(flag);
    return at === -1 ? fallback : args[at + 1];
  };
  const cases = Number(value('--cases', '300'));
  const seed = Number(value('--seed', '42'));
  const out = value('--out', null);
  const files = value('--files', null);
  // `--level 11` writes a file as version 0.3 left it, for trying the upgrade.
  const level = Number(value('--level', String(NEWEST_LEVEL)));
  const root = resolve(value('--root', defaultRoot));
  if (!Number.isInteger(cases) || cases < 10) throw new Error('--cases must be a whole number of 10 or more.');
  if (!out) throw new Error('Say where to write the file with --out <file>. Keep it outside the repository: generated files are never committed.');
  const path = resolve(out);
  if (path.startsWith(`${root}/`) || path.startsWith(`${root}\\`)) throw new Error('Write the file outside the repository: generated files are never committed.');
  if (existsSync(path)) rmSync(path);

  const started = Date.now();
  const db = await createAppDatabase(root, path, level);
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
  db.exec('BEGIN');
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const facts = fillPractice(db, { cases, seed, appVersion: version, level });
  db.exec('COMMIT');
  db.exec('PRAGMA journal_mode = DELETE;');
  db.exec('VACUUM');
  const counts = countRows(db);
  let folderFiles = 0;
  if (files) folderFiles = writeCaseFolder(db, facts.busyCaseId, resolve(files));
  db.close();
  const summary = { cases, seed, level, ...facts, sizeBytes: statSync(path).size, seconds: (Date.now() - started) / 1000, counts };
  writeFileSync(`${path}.json`, `${JSON.stringify(summary, null, 2)}\n`);
  const rows = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`Wrote ${path} (${(summary.sizeBytes / 1048576).toFixed(1)} MB, ${rows} rows, ${summary.seconds.toFixed(1)} s) and ${path}.json.`);
  if (files) console.log(`Wrote ${folderFiles} files for the busiest case under ${resolve(files)}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
