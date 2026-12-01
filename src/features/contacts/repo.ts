// Contacts feature data: who is on which case, and the contact rules the
// shared contact functions do not cover. Contacts themselves are read and
// written through `src/shared/contacts.ts`.

import { getDb, isForeignKeyViolation, isUniqueViolation } from '../../lib/db';
import type { Created } from '../../shared/arrivalNotice';
import { CASE_STATUS_LABELS, type CaseStatus } from '../../shared/cases';
import {
  createContact,
  getContact,
  updateContact,
  type Contact,
  type ContactCategory,
  type ContactKind,
} from '../../shared/contacts';
import { MAX_WEB_ADDRESS, webAddressFor } from '../../lib/web';

export const RELATIONSHIPS = ['client', 'attorney', 'paralegal', 'subject', 'witness', 'opposing_party', 'other'] as const;
export type Relationship = (typeof RELATIONSHIPS)[number];

export const RELATIONSHIP_LABELS: Record<Relationship, string> = {
  client: 'Client',
  attorney: 'Attorney',
  paralegal: 'Paralegal',
  subject: 'Subject',
  witness: 'Witness',
  opposing_party: 'Opposing party',
  other: 'Other',
};

export const LIMITS = { name: 200, role: 100, email: 200, phone: 50, address: 500, notes: 5000, website: MAX_WEB_ADDRESS, linkNotes: 1000 } as const;

/** What the contact form holds. */
export interface ContactValues {
  kind: ContactKind;
  name: string;
  organisationId: number | null;
  role: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  website: string;
  isClient: boolean;
  categories: ContactCategory[];
}

export type ContactProblems = Partial<Record<keyof ContactValues, string>>;

/**
 * Checks a contact before saving and says what is wrong in plain words, by
 * field. `id` is null for a new contact; `peopleCount` is how many people
 * belong to this contact as their organization.
 */
export function contactProblems(values: ContactValues, id: number | null, peopleCount = 0): ContactProblems {
  const problems: ContactProblems = {};
  const tooLong = (key: 'name' | 'role' | 'email' | 'phone' | 'address' | 'notes' | 'website', label: string) => {
    if (values[key].trim().length > LIMITS[key] && problems[key] === undefined) {
      problems[key] = `${label} is too long. Keep it under ${LIMITS[key]} characters.`;
    }
  };
  if (values.name.trim() === '') problems.name = 'Enter a name for the contact.';
  tooLong('name', 'The name');
  tooLong('role', 'The role');
  tooLong('email', 'The email address');
  tooLong('phone', 'The phone number');
  tooLong('address', 'The address');
  tooLong('notes', 'The notes');
  tooLong('website', 'The website');
  if (values.website.trim() !== '' && problems.website === undefined && webAddressFor(values.website) === null) {
    problems.website = 'This does not look like a website address. Type it as it appears in the browser, like www.example.com.';
  }
  const email = values.email.trim();
  if (email !== '' && problems.email === undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    problems.email = 'This does not look like an email address. Check it for typing mistakes.';
  }
  if (values.organisationId !== null) {
    if (id !== null && values.organisationId === id) {
      problems.organisationId = 'A contact cannot be its own organization.';
    } else if (values.kind === 'organisation') {
      problems.organisationId = 'An organization cannot belong to another organization.';
    }
  }
  if (values.kind === 'person' && peopleCount > 0) {
    problems.kind = `${peopleCount === 1 ? '1 person belongs' : `${peopleCount} people belong`} to this organization. Move them to another organization before changing it to a person.`;
  }
  return problems;
}

/** Creates or updates a contact after the rules above. Throws the first problem in plain words. */
export async function saveContact(id: number | null, values: ContactValues): Promise<Created<Contact>> {
  const peopleCount = id !== null && values.kind === 'person' ? (await listPeopleOfOrganisation(id)).length : 0;
  const problems = contactProblems(values, id, peopleCount);
  const first = Object.values(problems)[0];
  if (first) throw new Error(first);
  return id === null ? createContact(values) : updateContact(id, values);
}

export interface Person {
  id: number;
  name: string;
  role: string;
  email: string;
  phone: string;
}

/** The people who belong to an organization, in name order. */
export async function listPeopleOfOrganisation(organisationId: number): Promise<Person[]> {
  const db = await getDb();
  return db.select<Person>(
    `SELECT id, name, role, email, phone FROM contacts
     WHERE organisation_id = $1 AND kind = 'person' ORDER BY name COLLATE NOCASE, id`,
    [organisationId],
  );
}

export interface ContactCase {
  id: number;
  title: string;
  status: CaseStatus;
  statusLabel: string;
  /** How the contact is involved: "Main client" and/or relationships, each once. */
  involvement: string[];
}

/**
 * The cases a contact is on: through `case_contacts`, or as the case's main
 * client. A case reached both ways is listed once. Newest first.
 */
export async function listCasesForContact(contactId: number): Promise<ContactCase[]> {
  const db = await getDb();
  const cases = await db.select<{ id: number; title: string; status: CaseStatus; clientContactId: number | null }>(
    `SELECT id, title, status, client_contact_id AS clientContactId FROM cases
     WHERE client_contact_id = $1 OR id IN (SELECT case_id FROM case_contacts WHERE contact_id = $1)
     ORDER BY created_at DESC, id DESC`,
    [contactId],
  );
  const links = await db.select<{ caseId: number; relationship: Relationship }>(
    'SELECT case_id AS caseId, relationship FROM case_contacts WHERE contact_id = $1 ORDER BY id',
    [contactId],
  );
  return cases.map((row) => {
    const involvement = new Set<string>();
    if (row.clientContactId === contactId) involvement.add('Main client');
    for (const link of links) if (link.caseId === row.id) involvement.add(RELATIONSHIP_LABELS[link.relationship]);
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      statusLabel: CASE_STATUS_LABELS[row.status] ?? row.status,
      involvement: [...involvement],
    };
  });
}

export interface CaseContact {
  /** The link's own id (a row of `case_contacts`). */
  id: number;
  caseId: number;
  contactId: number;
  relationship: Relationship;
  notes: string;
  contactName: string;
  contactKind: ContactKind;
  organisationName: string | null;
  email: string;
  phone: string;
}

/** The contacts linked to a case, in name order. */
export async function listCaseContacts(caseId: number): Promise<CaseContact[]> {
  const db = await getDb();
  return db.select<CaseContact>(
    `SELECT cc.id, cc.case_id AS caseId, cc.contact_id AS contactId, cc.relationship, cc.notes,
            c.name AS contactName, c.kind AS contactKind, o.name AS organisationName, c.email, c.phone
     FROM case_contacts cc
     JOIN contacts c ON c.id = cc.contact_id
     LEFT JOIN contacts o ON o.id = c.organisation_id
     WHERE cc.case_id = $1
     ORDER BY c.name COLLATE NOCASE, cc.id`,
    [caseId],
  );
}

/** Links a contact to a case. The same contact may be on a case in several relationships, but not the same one twice. */
export async function addCaseContact(input: {
  caseId: number;
  contactId: number;
  relationship: Relationship;
  notes: string;
}): Promise<void> {
  if (!RELATIONSHIPS.includes(input.relationship)) throw new Error('Choose how this person is involved in the case.');
  const notes = input.notes.trim();
  if (notes.length > LIMITS.linkNotes) {
    throw new Error(`The notes are too long. Keep them under ${LIMITS.linkNotes} characters.`);
  }
  const db = await getDb();
  try {
    await db.execute('INSERT INTO case_contacts (case_id, contact_id, relationship, notes) VALUES ($1, $2, $3, $4)', [
      input.caseId,
      input.contactId,
      input.relationship,
      notes,
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      const contact = await getContact(input.contactId).catch(() => null);
      throw new Error(
        `${contact ? contact.name : 'This contact'} is already on this case as ${RELATIONSHIP_LABELS[input.relationship].toLowerCase()}. Choose a different relationship to add them again.`,
      );
    }
    if (isForeignKeyViolation(error)) {
      throw new Error('The case or the contact no longer exists. Go back to the case list and try again.');
    }
    throw error;
  }
}

/** Removes one link. The contact and the case stay. Removing a link that is already gone does nothing. */
export async function removeCaseContact(linkId: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM case_contacts WHERE id = $1', [linkId]);
}

/** Where to add a new person already linked to an organization ("Add a person here"). */
export function addPersonPath(organisationId: number): string {
  return `/contacts/new?organisation=${organisationId}`;
}

/**
 * The organization a new contact starts linked to, from the `organisation`
 * in `addPersonPath`, or `null` when there is none or it is not an id. Saving
 * still checks that it is an organization that exists.
 */
export function presetOrganisationId(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
