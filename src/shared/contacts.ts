// Contacts: the people and organizations the PI works with (attorneys, law
// firms, subjects, witnesses). Which cases a contact is on lives in
// `case_contacts`, owned by the contacts feature.

import { getDb } from '../lib/db';
import { likePattern } from './cases';

export const CONTACT_KINDS = ['person', 'organisation'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const CONTACT_KIND_LABELS: Record<ContactKind, string> = {
  person: 'Person',
  organisation: 'Organization',
};

export interface Contact {
  id: number;
  kind: ContactKind;
  name: string;
  /** For a person: the organization they belong to. */
  organisationId: number | null;
  /** The organization's name, read alongside the contact. Not a column; cannot be written. */
  organisationName: string | null;
  role: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  isClient: boolean;
  /** UTC from SQLite, `YYYY-MM-DD HH:MM:SS`. */
  createdAt: string;
  /** UTC from SQLite, `YYYY-MM-DD HH:MM:SS`. */
  updatedAt: string;
}

type WritableContactFields = Omit<Contact, 'id' | 'organisationName' | 'createdAt' | 'updatedAt'>;
export type NewContactInput = Pick<WritableContactFields, 'name'> & Partial<Omit<WritableContactFields, 'name'>>;
export type ContactPatch = Partial<WritableContactFields>;

export interface ContactFilter {
  /** Matches name, email, phone, role and the organization's name, ignoring case. */
  search?: string;
  kind?: ContactKind;
  clientsOnly?: boolean;
}

const COLUMNS: Record<keyof WritableContactFields, string> = {
  kind: 'kind',
  name: 'name',
  organisationId: 'organisation_id',
  role: 'role',
  email: 'email',
  phone: 'phone',
  address: 'address',
  notes: 'notes',
  isClient: 'is_client',
};

const SELECT_CONTACT = `SELECT c.id, c.kind, c.name, c.organisation_id AS organisationId, o.name AS organisationName,
  c.role, c.email, c.phone, c.address, c.notes, c.is_client AS isClient,
  c.created_at AS createdAt, c.updated_at AS updatedAt
FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id`;

type ContactRow = Omit<Contact, 'isClient'> & { isClient: number };

const fromRow = (row: ContactRow): Contact => ({ ...row, isClient: row.isClient === 1 });

function whereFor(filter: ContactFilter): { where: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.kind !== undefined) {
    if (!CONTACT_KINDS.includes(filter.kind)) throw new Error(`Unknown contact kind "${filter.kind}".`);
    params.push(filter.kind);
    where.push(`c.kind = $${params.length}`);
  }
  if (filter.clientsOnly) where.push('c.is_client = 1');
  const search = filter.search?.trim() ?? '';
  if (search !== '') {
    params.push(likePattern(search));
    const p = `$${params.length}`;
    where.push(`(c.name LIKE ${p} ESCAPE '\\' OR c.email LIKE ${p} ESCAPE '\\' OR c.phone LIKE ${p} ESCAPE '\\'
      OR c.role LIKE ${p} ESCAPE '\\' OR o.name LIKE ${p} ESCAPE '\\')`);
  }
  return { where: where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '', params };
}

/**
 * Contacts in name order, every column. With `limit`, only the first that
 * many: a picker or a search needs a screenful, not the whole table.
 */
export async function listContacts(filter: ContactFilter = {}, limit?: number): Promise<Contact[]> {
  const { where, params } = whereFor(filter);
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('Ask for at least one contact.');
  const db = await getDb();
  const rows = await db.select<ContactRow>(
    `${SELECT_CONTACT}${where} ORDER BY c.name COLLATE NOCASE, c.id${limit !== undefined ? ` LIMIT $${params.length + 1}` : ''}`,
    limit !== undefined ? [...params, limit] : params,
  );
  return rows.map(fromRow);
}

/** One row of the contact list: no address or notes. */
export type ContactListRow = Pick<
  Contact,
  'id' | 'kind' | 'name' | 'organisationId' | 'organisationName' | 'role' | 'email' | 'phone' | 'isClient'
>;

/** The first `limit` contacts that match, in name order, and how many match in all. Two statements. */
export async function listContactPage(filter: ContactFilter, limit: number): Promise<{ rows: ContactListRow[]; total: number }> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Ask for at least one contact.');
  const { where, params } = whereFor(filter);
  const db = await getDb();
  const [rows, count] = await Promise.all([
    db.select<Omit<ContactListRow, 'isClient'> & { isClient: number }>(
      `SELECT c.id, c.kind, c.name, c.organisation_id AS organisationId, o.name AS organisationName, c.role, c.email, c.phone, c.is_client AS isClient
       FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id${where}
       ORDER BY c.name COLLATE NOCASE, c.id LIMIT $${params.length + 1}`,
      [...params, limit],
    ),
    db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id${where}`, params),
  ]);
  return { rows: rows.map((row) => ({ ...row, isClient: row.isClient === 1 })), total: count[0]?.n ?? 0 };
}

export async function getContact(id: number): Promise<Contact | null> {
  const db = await getDb();
  const rows = await db.select<ContactRow>(`${SELECT_CONTACT} WHERE c.id = $1`, [id]);
  return rows.length > 0 ? fromRow(rows[0]) : null;
}

/**
 * Thrown by `createContact` when the contact was saved but reading it back
 * failed. Carries the new contact's id, so a caller that retries can use the
 * saved contact instead of creating a second one.
 */
export class ContactSavedButNotReadError extends Error {
  constructor(readonly contactId: number, cause?: unknown) {
    super('The contact was saved but could not be read back. Reopen the contact list to find it.', { cause });
    this.name = 'ContactSavedButNotReadError';
  }
}

/**
 * Creates a contact. Only `name` is required; `kind` defaults to person. If
 * the contact is saved but cannot be read back, throws
 * `ContactSavedButNotReadError` with its id.
 */
export async function createContact(input: NewContactInput): Promise<Contact> {
  const fields = await checked(input, null);
  const keys = Object.keys(fields) as (keyof WritableContactFields)[];
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO contacts (${keys.map((key) => COLUMNS[key]).join(', ')}) VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
    keys.map((key) => fields[key]),
  );
  const id = result.lastInsertId;
  let created: Contact | null;
  try {
    created = await getContact(id);
  } catch (error) {
    throw new ContactSavedButNotReadError(id, error);
  }
  if (!created) throw new ContactSavedButNotReadError(id);
  return created;
}

/** Changes the given fields, sets `updated_at`, and returns the updated contact. */
export async function updateContact(id: number, patch: ContactPatch): Promise<Contact> {
  const fields = await checked(patch, id);
  const keys = Object.keys(fields) as (keyof WritableContactFields)[];
  const db = await getDb();
  const sets = [...keys.map((key, n) => `${COLUMNS[key]} = $${n + 1}`), "updated_at = datetime('now')"];
  const result = await db.execute(`UPDATE contacts SET ${sets.join(', ')} WHERE id = $${keys.length + 1}`, [
    ...keys.map((key) => fields[key]),
    id,
  ]);
  if (result.rowsAffected === 0) throw new Error('This contact no longer exists.');
  const updated = await getContact(id);
  if (!updated) throw new Error('This contact no longer exists.');
  return updated;
}

/**
 * Deletes a contact. The database removes it from its cases (`case_contacts`),
 * clears it as any case's client and as any person's organization; the cases
 * and people themselves stay. Deleting a contact that is already gone does
 * nothing.
 */
export async function deleteContact(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM contacts WHERE id = $1', [id]);
}

async function checked(input: ContactPatch, id: number | null): Promise<Partial<Record<keyof WritableContactFields, unknown>>> {
  const out: Partial<Record<keyof WritableContactFields, unknown>> = {};
  for (const [key, value] of Object.entries(input) as [keyof WritableContactFields, unknown][]) {
    if (!(key in COLUMNS)) throw new Error(`Contacts have no field called "${key}".`);
    if (value === undefined) continue;
    out[key] = typeof value === 'string' && key !== 'notes' && key !== 'address' ? value.trim() : value;
  }
  if (id === null || 'name' in out) {
    if (typeof out.name !== 'string' || out.name === '') throw new Error('Enter a name for the contact.');
  }
  if (out.kind !== undefined && !CONTACT_KINDS.includes(out.kind as ContactKind)) {
    throw new Error(`Unknown contact kind "${String(out.kind)}".`);
  }
  for (const key of ['role', 'email', 'phone', 'address', 'notes'] as const) {
    if (key in out && typeof out[key] !== 'string') throw new Error(`The contact's ${key} must be text.`);
  }
  if ('isClient' in out) {
    if (typeof out.isClient !== 'boolean') throw new Error('"Is a client" must be true or false.');
    out.isClient = out.isClient ? 1 : 0;
  }
  if (out.organisationId !== undefined && out.organisationId !== null) {
    if (!Number.isSafeInteger(out.organisationId)) throw new Error('The organization must be a contact id or none.');
    if (out.organisationId === id) throw new Error('A contact cannot belong to itself.');
    const organisation = await getContact(out.organisationId as number);
    if (!organisation) throw new Error('The chosen organization no longer exists. Choose another.');
    if (organisation.kind !== 'organisation') throw new Error(`"${organisation.name}" is a person, not an organization.`);
  }
  return out;
}
