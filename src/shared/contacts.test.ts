import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../lib/db';
import { createTestDb } from '../test/db';
import { createCase, getCase } from './cases';
import { ContactSavedButNotReadError, createContact, deleteContact, getContact, listContacts, updateContact } from './contacts';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

describe('createContact', () => {
  it('needs only a name; a contact is a person by default', async () => {
    const created = await createContact({ name: '  Dana Whitfield ' });
    expect(created).toMatchObject({
      name: 'Dana Whitfield',
      kind: 'person',
      organisationId: null,
      organisationName: null,
      role: '',
      email: '',
      phone: '',
      address: '',
      notes: '',
      isClient: false,
    });
    expect(created.updatedAt).toBe(created.createdAt);
  });

  it('links a person to their organization and reads its name', async () => {
    const firm = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation', isClient: true });
    const person = await createContact({ name: 'Dana Whitfield', organisationId: firm.id, role: 'Attorney' });
    expect(firm.isClient).toBe(true);
    expect(person).toMatchObject({ organisationId: firm.id, organisationName: 'Marlow & Pierce LLP' });
  });

  it('refuses bad input in plain words', async () => {
    await expect(createContact({ name: '' })).rejects.toThrow('Enter a name for the contact.');
    await expect(createContact({ name: 'X', kind: 'robot' as never })).rejects.toThrow(/Unknown contact kind/);
    const person = await createContact({ name: 'Dana' });
    await expect(createContact({ name: 'Y', organisationId: person.id })).rejects.toThrow(/is a person, not an organization/);
    await expect(createContact({ name: 'Y', organisationId: 999 })).rejects.toThrow(/no longer exists/);
  });
});

describe('createContact when the new contact cannot be read back', () => {
  it('throws an error that carries the id of the saved contact', async () => {
    const select = vi.spyOn(db, 'select').mockRejectedValueOnce(new Error('database is locked'));
    const error = await createContact({ name: 'Dana Whitfield' }).catch((caught: unknown) => caught);
    select.mockRestore();

    expect(error).toBeInstanceOf(ContactSavedButNotReadError);
    expect((error as Error).message).toMatch(/saved but could not be read back/);
    const [saved] = await listContacts();
    expect((error as ContactSavedButNotReadError).contactId).toBe(saved.id);
    expect(saved.name).toBe('Dana Whitfield');
  });
});

describe('listContacts', () => {
  beforeEach(async () => {
    const firm = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation', isClient: true });
    await createContact({ name: 'dana Whitfield', organisationId: firm.id, email: 'dw@mp.example', isClient: true });
    await createContact({ name: 'Ray Okafor', role: 'Subject', phone: '(916) 555-0101' });
  });

  it('lists in name order, ignoring case', async () => {
    expect((await listContacts()).map((c) => c.name)).toEqual(['dana Whitfield', 'Marlow & Pierce LLP', 'Ray Okafor']);
  });

  it('filters by kind and by clients', async () => {
    expect((await listContacts({ kind: 'organisation' })).map((c) => c.name)).toEqual(['Marlow & Pierce LLP']);
    expect((await listContacts({ kind: 'person' })).map((c) => c.name)).toEqual(['dana Whitfield', 'Ray Okafor']);
    expect((await listContacts({ clientsOnly: true })).map((c) => c.name)).toEqual(['dana Whitfield', 'Marlow & Pierce LLP']);
    expect((await listContacts({ clientsOnly: true, kind: 'person' })).map((c) => c.name)).toEqual(['dana Whitfield']);
  });

  it('searches name, email, phone, role and organization', async () => {
    const names = async (search: string) => (await listContacts({ search })).map((c) => c.name);
    expect(await names('WHIT')).toEqual(['dana Whitfield']);
    expect(await names('mp.example')).toEqual(['dana Whitfield']);
    expect(await names('555-0101')).toEqual(['Ray Okafor']);
    expect(await names('subject')).toEqual(['Ray Okafor']);
    expect(await names('pierce')).toEqual(['dana Whitfield', 'Marlow & Pierce LLP']);
  });
});

describe('updateContact', () => {
  it('changes the given fields and sets updated_at', async () => {
    const created = await createContact({ name: 'Dana', email: 'old@example.com' });
    await db.execute("UPDATE contacts SET updated_at = '2000-01-01 00:00:00' WHERE id = $1", [created.id]);
    const updated = await updateContact(created.id, { email: 'new@example.com', isClient: true });
    expect(updated).toMatchObject({ name: 'Dana', email: 'new@example.com', isClient: true });
    expect(updated.updatedAt > '2000-01-01 00:00:00').toBe(true);
    expect(updated.createdAt).toBe(created.createdAt);
  });

  it('refuses a missing contact and a contact belonging to itself', async () => {
    const org = await createContact({ name: 'Firm', kind: 'organisation' });
    await expect(updateContact(999, { name: 'X' })).rejects.toThrow('This contact no longer exists.');
    await expect(updateContact(org.id, { organisationId: org.id })).rejects.toThrow('A contact cannot belong to itself.');
  });
});

describe('deleteContact', () => {
  it('removes the contact from its cases but keeps the cases and its people', async () => {
    const firm = await createContact({ name: 'Firm', kind: 'organisation', isClient: true });
    const person = await createContact({ name: 'Dana', organisationId: firm.id });
    const record = await createCase({ title: 'Case', folderPath: 'a', clientContactId: firm.id });
    await db.execute("INSERT INTO case_contacts (case_id, contact_id, relationship) VALUES ($1, $2, 'client')", [
      record.id,
      firm.id,
    ]);

    await deleteContact(firm.id);

    expect(await getContact(firm.id)).toBeNull();
    expect((await getCase(record.id))!.clientContactId).toBeNull();
    expect((await getContact(person.id))!.organisationId).toBeNull();
    expect(await db.select('SELECT * FROM case_contacts')).toEqual([]);
    // Deleting again is harmless.
    await expect(deleteContact(firm.id)).resolves.toBeUndefined();
  });
});
