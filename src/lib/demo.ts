// Sample records for the browser preview (`?demo=1`), so screens can be
// reviewed without typing. Every name here is made up.
//
// The first case's folder holds two files. The second case's folder is on a
// network drive that the preview treats as offline, so the "folder cannot be
// reached" messages can be reviewed too.

import type { Db } from './db';
import { PREVIEW_CASES_FOLDER, registerPreviewFolder } from './files';
import { todayIso } from './format';

export const DEMO_REACHABLE_FOLDER = `${PREVIEW_CASES_FOLDER}\\Harlow v. Brennan Logistics`;
export const DEMO_OFFLINE_FOLDER = '\\\\DS220\\Cases\\Okafor background check';

function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return todayIso(date);
}

export async function seedDemoData(db: Db): Promise<void> {
  const firm = await db.execute(
    `INSERT INTO contacts (kind, name, email, phone, address, is_client)
     VALUES ('organisation', $1, $2, $3, $4, 1)`,
    ['Marlow & Pierce LLP', 'office@marlowpierce.example', '(916) 555-0142', '1200 K Street, Suite 400, Sacramento, CA 95814'],
  );
  const attorney = await db.execute(
    `INSERT INTO contacts (kind, name, organisation_id, role, email, phone, is_client)
     VALUES ('person', $1, $2, $3, $4, $5, 1)`,
    ['Dana Whitfield', firm.lastInsertId, 'Attorney', 'dwhitfield@marlowpierce.example', '(916) 555-0178'],
  );

  const first = await db.execute(
    `INSERT INTO cases (title, folder_path, case_type, client_contact_id, client_reference,
       juris_state, juris_county, juris_court, court_case_number, due_date, summary)
     VALUES ($1, $2, 'civil', $3, $4, 'California', 'Sacramento', 'Superior Court', $5, $6, $7)`,
    [
      'Harlow v. Brennan Logistics',
      DEMO_REACHABLE_FOLDER,
      firm.lastInsertId,
      'MP-2026-118',
      '26CV004512',
      daysFromToday(10),
      'Serve a deposition subpoena on the former warehouse manager.',
    ],
  );
  await db.execute(
    `INSERT INTO case_contacts (case_id, contact_id, relationship) VALUES ($1, $2, 'attorney')`,
    [first.lastInsertId, attorney.lastInsertId],
  );
  for (const service of ['service_of_process', 'locate']) {
    await db.execute('INSERT INTO case_services (case_id, service) VALUES ($1, $2)', [first.lastInsertId, service]);
  }

  // Recorded the way test build 0.1.0 stored cases: free-text client and
  // jurisdiction, no structured fields.
  const second = await db.execute(
    `INSERT INTO cases (title, client, jurisdiction, folder_path, case_type, status)
     VALUES ($1, $2, $3, $4, 'not_set', 'on_hold')`,
    ['Okafor background check', 'Dana Whitfield, Marlow & Pierce', 'Placer County', DEMO_OFFLINE_FOLDER],
  );
  await db.execute("INSERT INTO case_services (case_id, service) VALUES ($1, 'background_check')", [second.lastInsertId]);

  // A records office the PI subpoenas, with a website.
  const office = await db.execute(
    `INSERT INTO contacts (kind, name, phone, address, website) VALUES ('organisation', $1, $2, $3, $4)`,
    ['Sacramento County Records Office', '(916) 555-0120', '700 H Street, Sacramento, CA 95814', 'https://records.example.com'],
  );
  for (const category of ['records_provider', 'court']) {
    await db.execute('INSERT INTO contact_categories (contact_id, category) VALUES ($1, $2)', [office.lastInsertId, category]);
  }

  const hour = 60 * 60 * 1000;
  registerPreviewFolder(DEMO_REACHABLE_FOLDER, [
    { name: 'RE_ Harlow subpoena request.msg', size: 48_640, modifiedMs: Date.now() - 2 * hour },
    { name: 'Deposition subpoena.pdf', size: 312_118, modifiedMs: Date.now() - 3 * hour },
    { name: 'Surveillance photos', size: 0, modifiedMs: Date.now() - 26 * hour, isDir: true },
    { name: 'Court documents', size: 0, modifiedMs: Date.now() - 50 * hour, isDir: true },
  ]);
  registerPreviewFolder(`${DEMO_REACHABLE_FOLDER}\\Surveillance photos`, [
    { name: 'IMG_2041.jpg', size: 3_481_002, modifiedMs: Date.now() - 26 * hour },
    { name: 'IMG_2042.jpg', size: 3_502_771, modifiedMs: Date.now() - 26 * hour },
    { name: 'Loading dock.mp4', size: 148_220_415, modifiedMs: Date.now() - 27 * hour },
    { name: 'Day 2', size: 0, modifiedMs: Date.now() - 20 * hour, isDir: true },
  ]);
  registerPreviewFolder(`${DEMO_REACHABLE_FOLDER}\\Surveillance photos\\Day 2`, [
    { name: 'IMG_2077.jpg', size: 2_998_113, modifiedMs: Date.now() - 20 * hour },
  ]);
  registerPreviewFolder(`${DEMO_REACHABLE_FOLDER}\\Court documents`, [
    { name: 'Complaint.pdf', size: 842_300, modifiedMs: Date.now() - 50 * hour },
    { name: 'Summons.docx', size: 38_912, modifiedMs: Date.now() - 49 * hour },
  ]);
}
