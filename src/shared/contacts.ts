// Contacts: the people and organizations the PI works with (attorneys, law
// firms, subjects, witnesses). Which cases a contact is on lives in
// `case_contacts`, owned by the contacts feature.

import { getDb } from '../lib/db';
import { asSentence, errorMessage, PartlySavedError } from '../lib/errors';
import { describeError, log } from '../lib/log';
import { cleanWebAddress } from '../lib/web';
import { likePattern } from './cases';
import type { Created } from './arrivalNotice';

export const CONTACT_KINDS = ['person', 'organisation'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const CONTACT_KIND_LABELS: Record<ContactKind, string> = {
  person: 'Person',
  organisation: 'Organization',
};

/**
 * What part a contact plays in the PI's work, several per contact. Stored in
 * `contact_categories` by id; the list lives here, not in the schema, so it
 * can grow without a migration. A stored id this version does not know is
 * left out when read. "Client" is not one of them: it stays the contact's
 * own tick (`isClient`), shown beside them.
 */
export const CONTACT_CATEGORIES = [
  'subject',
  'vendor',
  'subcontractor',
  'database_provider',
  'records_provider',
  'law_enforcement',
  'court',
] as const;
export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export const CONTACT_CATEGORY_LABELS: Record<ContactCategory, string> = {
  subject: 'Subject',
  vendor: 'Vendor',
  subcontractor: 'Subcontractor',
  database_provider: 'Database provider',
  records_provider: 'Records provider',
  law_enforcement: 'Law enforcement',
  court: 'Court',
};

/** A contact's labels in one row: "Client" first when ticked, then the categories in the list's order. */
export function contactLabels(contact: { isClient: boolean; categories: readonly ContactCategory[] }): string[] {
  return [
    ...(contact.isClient ? ['Client'] : []),
    ...CONTACT_CATEGORIES.filter((category) => contact.categories.includes(category)).map((category) => CONTACT_CATEGORY_LABELS[category]),
  ];
}

/** The categories in a stored JSON array, known ones only, each once, in the list's order. */
function categoriesFrom(json: unknown): ContactCategory[] {
  let parsed: unknown = [];
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : [];
  } catch {
    parsed = [];
  }
  const found = new Set(Array.isArray(parsed) ? parsed : []);
  return CONTACT_CATEGORIES.filter((category) => found.has(category));
}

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
  /** As typed. Opened only as an http or https address (src/lib/web.ts). */
  website: string;
  isClient: boolean;
  /** In the list's order. Kept in `contact_categories`, not a column. */
  categories: ContactCategory[];
  /** UTC from SQLite, `YYYY-MM-DD HH:MM:SS`. */
  createdAt: string;
  /** UTC from SQLite, `YYYY-MM-DD HH:MM:SS`. */
  updatedAt: string;
}

type WritableContactFields = Omit<Contact, 'id' | 'organisationName' | 'createdAt' | 'updatedAt' | 'categories'>;
export type NewContactInput = Pick<WritableContactFields, 'name'> &
  Partial<Omit<WritableContactFields, 'name'>> & { categories?: readonly ContactCategory[] };
export type ContactPatch = Partial<WritableContactFields> & { categories?: readonly ContactCategory[] };

export interface ContactFilter {
  /** Matches name, email, phone, role and the organization's name, ignoring case. */
  search?: string;
  kind?: ContactKind;
  clientsOnly?: boolean;
  /** Only contacts with this category. */
  category?: ContactCategory;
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
  website: 'website',
  isClient: 'is_client',
};

/** Contact `c`'s categories as a JSON array of ids. */
const CATEGORIES_SQL = '(SELECT json_group_array(g.category) FROM contact_categories g WHERE g.contact_id = c.id)';

const SELECT_CONTACT = `SELECT c.id, c.kind, c.name, c.organisation_id AS organisationId, o.name AS organisationName,
  c.role, c.email, c.phone, c.address, c.notes, c.website, c.is_client AS isClient,
  c.created_at AS createdAt, c.updated_at AS updatedAt, ${CATEGORIES_SQL} AS categoriesJson
FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id`;

type ContactRow = Omit<Contact, 'isClient' | 'categories'> & { isClient: number; categoriesJson: string | null };

const fromRow = ({ categoriesJson, ...row }: ContactRow): Contact => ({
  ...row,
  isClient: row.isClient === 1,
  categories: categoriesFrom(categoriesJson),
});

function whereFor(filter: ContactFilter): { where: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.kind !== undefined) {
    if (!CONTACT_KINDS.includes(filter.kind)) throw new Error(`Unknown contact kind "${filter.kind}".`);
    params.push(filter.kind);
    where.push(`c.kind = $${params.length}`);
  }
  if (filter.clientsOnly) where.push('c.is_client = 1');
  if (filter.category !== undefined) {
    if (!CONTACT_CATEGORIES.includes(filter.category)) throw new Error(`Unknown contact category "${filter.category}".`);
    params.push(filter.category);
    where.push(`EXISTS (SELECT 1 FROM contact_categories g WHERE g.contact_id = c.id AND g.category = $${params.length})`);
  }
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
  'id' | 'kind' | 'name' | 'organisationId' | 'organisationName' | 'role' | 'email' | 'phone' | 'isClient' | 'categories'
>;

/** The first `limit` contacts that match, in name order, and how many match in all. Two statements. */
export async function listContactPage(filter: ContactFilter, limit: number): Promise<{ rows: ContactListRow[]; total: number }> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Ask for at least one contact.');
  const { where, params } = whereFor(filter);
  const db = await getDb();
  const [rows, count] = await Promise.all([
    db.select<Omit<ContactListRow, 'isClient' | 'categories'> & { isClient: number; categoriesJson: string | null }>(
      `SELECT c.id, c.kind, c.name, c.organisation_id AS organisationId, o.name AS organisationName, c.role, c.email, c.phone,
         c.is_client AS isClient, ${CATEGORIES_SQL} AS categoriesJson
       FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id${where}
       ORDER BY c.name COLLATE NOCASE, c.id LIMIT $${params.length + 1}`,
      [...params, limit],
    ),
    db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM contacts c LEFT JOIN contacts o ON o.id = c.organisation_id${where}`, params),
  ]);
  return {
    rows: rows.map(({ categoriesJson, ...row }) => ({ ...row, isClient: row.isClient === 1, categories: categoriesFrom(categoriesJson) })),
    total: count[0]?.n ?? 0,
  };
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
export async function createContact(input: NewContactInput): Promise<Created<Contact>> {
  const { categories, ...columns } = input;
  const wanted = categories === undefined ? undefined : checkedCategories(categories);
  const fields = await checked(columns, null);
  const keys = Object.keys(fields) as (keyof WritableContactFields)[];
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO contacts (${keys.map((key) => COLUMNS[key]).join(', ')}) VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
    keys.map((key) => fields[key]),
  );
  const id = result.lastInsertId;
  let warning: string | undefined;
  if (wanted !== undefined && wanted.length > 0) {
    try {
      await writeCategories(id, wanted);
    } catch (error) {
      // The contact itself is saved, and a caller that saw an error would add
      // it again. So the caller carries on, and tells the PI with `warning`.
      log.warn('Contact categories not saved with the new contact', { contactId: id, error: describeError(error) });
      warning = CONTACT_CATEGORIES_NOT_SAVED;
    }
  }
  let created: Contact | null;
  try {
    created = await getContact(id);
  } catch (error) {
    throw new ContactSavedButNotReadError(id, error);
  }
  if (!created) throw new ContactSavedButNotReadError(id);
  return warning === undefined ? created : { ...created, warning };
}

/** Said on the contact's page when a new contact's categories could not be saved. */
export const CONTACT_CATEGORIES_NOT_SAVED =
  'The contact was added, but its categories were not saved. Tick them under Categories and choose Save changes.';

/** Changes the given fields, sets `updated_at`, and returns the updated contact. */
export async function updateContact(id: number, patch: ContactPatch): Promise<Contact> {
  const { categories, ...columns } = patch;
  const wanted = categories === undefined ? undefined : checkedCategories(categories);
  const fields = await checked(columns, id);
  const keys = Object.keys(fields) as (keyof WritableContactFields)[];
  const db = await getDb();
  const sets = [...keys.map((key, n) => `${COLUMNS[key]} = $${n + 1}`), "updated_at = datetime('now')"];
  const result = await db.execute(`UPDATE contacts SET ${sets.join(', ')} WHERE id = $${keys.length + 1}`, [
    ...keys.map((key) => fields[key]),
    id,
  ]);
  if (result.rowsAffected === 0) throw new Error('This contact no longer exists.');
  if (wanted !== undefined) {
    try {
      await writeCategories(id, wanted);
    } catch (error) {
      throw new PartlySavedError(
        `The contact’s other changes were saved, but its categories may not all have been: ${asSentence(errorMessage(error))} Check the ticks under Categories and choose Save changes again.`,
        { cause: error },
      );
    }
  }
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

function checkedCategories(categories: readonly ContactCategory[]): ContactCategory[] {
  if (!Array.isArray(categories)) throw new Error('The categories must be a list.');
  for (const category of categories) {
    if (!CONTACT_CATEGORIES.includes(category)) throw new Error(`Unknown contact category "${String(category)}".`);
  }
  return CONTACT_CATEGORIES.filter((category) => categories.includes(category));
}

/**
 * Makes a contact's categories exactly `wanted`: two statements, each whole
 * on its own, adding first, so a failure between them leaves an extra
 * category, never a missing one. A category this version does not know is
 * kept.
 */
async function writeCategories(contactId: number, wanted: readonly ContactCategory[]): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT OR IGNORE INTO contact_categories (contact_id, category)
     SELECT $1, value FROM json_each($2) WHERE EXISTS (SELECT 1 FROM contacts WHERE id = $1)`,
    [contactId, JSON.stringify(wanted)],
  );
  await db.execute(
    `DELETE FROM contact_categories WHERE contact_id = $1
       AND category IN (SELECT value FROM json_each($3)) AND category NOT IN (SELECT value FROM json_each($2))`,
    [contactId, JSON.stringify(wanted), JSON.stringify(CONTACT_CATEGORIES)],
  );
}

async function checked(input: ContactPatch, id: number | null): Promise<Partial<Record<keyof WritableContactFields, unknown>>> {
  const out: Partial<Record<keyof WritableContactFields, unknown>> = {};
  for (const [key, value] of Object.entries(input) as [keyof WritableContactFields, unknown][]) {
    if (!(key in COLUMNS)) throw new Error(`Contacts have no field called "${key}".`);
    if (value === undefined) continue;
    // A website is saved without the invisible characters a copied address often carries.
    out[key] = key === 'website' && typeof value === 'string' ? cleanWebAddress(value) : typeof value === 'string' && key !== 'notes' && key !== 'address' ? value.trim() : value;
  }
  if (id === null || 'name' in out) {
    if (typeof out.name !== 'string' || out.name === '') throw new Error('Enter a name for the contact.');
  }
  if (out.kind !== undefined && !CONTACT_KINDS.includes(out.kind as ContactKind)) {
    throw new Error(`Unknown contact kind "${String(out.kind)}".`);
  }
  for (const key of ['role', 'email', 'phone', 'address', 'notes', 'website'] as const) {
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
