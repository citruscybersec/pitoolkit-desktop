import { beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../lib/db';
import { createCase, getCase } from '../../shared/cases';
import { createContact, deleteContact, getContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import {
  addCaseContact,
  addPersonPath,
  contactProblems,
  listCaseContacts,
  listCasesForContact,
  listPeopleOfOrganisation,
  presetOrganisationId,
  removeCaseContact,
  saveContact,
  type ContactValues,
} from './repo';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

const newCase = (title: string, extra: Record<string, unknown> = {}) =>
  createCase({ title, folderPath: `C:\\Cases\\${title}`, ...extra });

const values = (extra: Partial<ContactValues> = {}): ContactValues => ({
  kind: 'person',
  name: 'Dana Whitfield',
  organisationId: null,
  role: '',
  email: '',
  phone: '',
  address: '',
  notes: '',
  website: '',
  isClient: false,
  categories: [],
  ...extra,
});

describe('linking contacts to a case', () => {
  it('links, lists with contact details, and unlinks without touching contact or case', async () => {
    const firm = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation' });
    const dana = await createContact({ name: 'Dana Whitfield', organisationId: firm.id, email: 'dw@mp.example' });
    const ray = await createContact({ name: 'ray Okafor' });
    const c = await newCase('Okafor');
    await addCaseContact({ caseId: c.id, contactId: ray.id, relationship: 'subject', notes: ' seen at the depot ' });
    await addCaseContact({ caseId: c.id, contactId: dana.id, relationship: 'attorney', notes: '' });

    const list = await listCaseContacts(c.id);
    expect(list.map((l) => l.contactName)).toEqual(['Dana Whitfield', 'ray Okafor']);
    expect(list[0]).toMatchObject({ relationship: 'attorney', organisationName: 'Marlow & Pierce LLP', email: 'dw@mp.example' });
    expect(list[1]).toMatchObject({ relationship: 'subject', notes: 'seen at the depot' });
    expect(await listCaseContacts(c.id + 1)).toEqual([]);

    await removeCaseContact(list[1].id);
    expect((await listCaseContacts(c.id)).map((l) => l.contactName)).toEqual(['Dana Whitfield']);
    expect(await getContact(ray.id)).not.toBeNull();
    expect(await getCase(c.id)).not.toBeNull();
    await expect(removeCaseContact(list[1].id)).resolves.toBeUndefined();
  });

  it('refuses the same contact in the same relationship twice, with a plain message', async () => {
    const dana = await createContact({ name: 'Dana Whitfield' });
    const c = await newCase('A');
    await addCaseContact({ caseId: c.id, contactId: dana.id, relationship: 'attorney', notes: '' });
    const again = addCaseContact({ caseId: c.id, contactId: dana.id, relationship: 'attorney', notes: 'x' });
    await expect(again).rejects.toThrow('Dana Whitfield is already on this case as attorney.');
    await expect(again).rejects.not.toThrow(/constraint/i);
    expect(await listCaseContacts(c.id)).toHaveLength(1);
  });

  it('allows the same contact in a different relationship, and on another case', async () => {
    const dana = await createContact({ name: 'Dana Whitfield' });
    const a = await newCase('A');
    const b = await newCase('B');
    await addCaseContact({ caseId: a.id, contactId: dana.id, relationship: 'attorney', notes: '' });
    await addCaseContact({ caseId: a.id, contactId: dana.id, relationship: 'client', notes: '' });
    await addCaseContact({ caseId: b.id, contactId: dana.id, relationship: 'attorney', notes: '' });
    expect(await listCaseContacts(a.id)).toHaveLength(2);
    expect(await listCaseContacts(b.id)).toHaveLength(1);
  });

  it('explains when the case or the contact has been deleted, and rejects bad input', async () => {
    const dana = await createContact({ name: 'Dana' });
    const c = await newCase('A');
    await expect(addCaseContact({ caseId: c.id, contactId: 9999, relationship: 'other', notes: '' })).rejects.toThrow(
      /no longer exists/,
    );
    await expect(addCaseContact({ caseId: 9999, contactId: dana.id, relationship: 'other', notes: '' })).rejects.toThrow(
      /no longer exists/,
    );
    await expect(addCaseContact({ caseId: c.id, contactId: dana.id, relationship: 'boss' as never, notes: '' })).rejects.toThrow(
      /Choose how/,
    );
    await expect(
      addCaseContact({ caseId: c.id, contactId: dana.id, relationship: 'other', notes: 'x'.repeat(1001) }),
    ).rejects.toThrow(/too long/);
    expect(await listCaseContacts(c.id)).toEqual([]);
  });
});

describe('people of an organization', () => {
  it('lists only the people who belong to it, in name order', async () => {
    const firm = await createContact({ name: 'Marlow & Pierce LLP', kind: 'organisation' });
    const other = await createContact({ name: 'Other Firm', kind: 'organisation' });
    await createContact({ name: 'zed Pierce', organisationId: firm.id, role: 'Partner' });
    await createContact({ name: 'Dana Whitfield', organisationId: firm.id });
    await createContact({ name: 'Elsewhere', organisationId: other.id });
    await createContact({ name: 'Loner' });
    const people = await listPeopleOfOrganisation(firm.id);
    expect(people.map((p) => p.name)).toEqual(['Dana Whitfield', 'zed Pierce']);
    expect(people[1].role).toBe('Partner');
    expect(await listPeopleOfOrganisation(9999)).toEqual([]);
  });
});

describe('cases for a contact', () => {
  it('finds cases through case_contacts and through the main client, listing a case once', async () => {
    const dana = await createContact({ name: 'Dana', isClient: true });
    const both = await newCase('Both', { clientContactId: dana.id });
    const viaLink = await newCase('Via link');
    const viaClient = await newCase('Via client', { clientContactId: dana.id });
    await newCase('Unrelated');
    await addCaseContact({ caseId: both.id, contactId: dana.id, relationship: 'client', notes: '' });
    await addCaseContact({ caseId: both.id, contactId: dana.id, relationship: 'attorney', notes: '' });
    await addCaseContact({ caseId: viaLink.id, contactId: dana.id, relationship: 'witness', notes: '' });

    const found = await listCasesForContact(dana.id);
    expect(found.map((c) => c.title).sort()).toEqual(['Both', 'Via client', 'Via link']);
    const by = Object.fromEntries(found.map((c) => [c.title, c.involvement]));
    expect(by['Both']).toEqual(['Main client', 'Client', 'Attorney']);
    expect(by['Via link']).toEqual(['Witness']);
    expect(by['Via client']).toEqual(['Main client']);
    expect(found.find((c) => c.id === viaClient.id)?.statusLabel).toBe('Open');
  });

  it('is empty for a contact on no case', async () => {
    const ray = await createContact({ name: 'Ray' });
    await newCase('A');
    expect(await listCasesForContact(ray.id)).toEqual([]);
  });
});

describe('deleting a contact', () => {
  it('removes its case links, clears the main client and organization, and keeps the cases and people', async () => {
    const firm = await createContact({ name: 'Firm', kind: 'organisation' });
    const dana = await createContact({ name: 'Dana', organisationId: firm.id });
    const c = await newCase('Keep me', { clientContactId: firm.id });
    const other = await newCase('Other');
    await addCaseContact({ caseId: c.id, contactId: firm.id, relationship: 'client', notes: '' });
    await addCaseContact({ caseId: c.id, contactId: dana.id, relationship: 'attorney', notes: '' });
    await addCaseContact({ caseId: other.id, contactId: firm.id, relationship: 'other', notes: '' });

    await deleteContact(firm.id);

    expect(await getContact(firm.id)).toBeNull();
    expect((await listCaseContacts(c.id)).map((l) => l.contactName)).toEqual(['Dana']);
    expect(await listCaseContacts(other.id)).toEqual([]);
    const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM case_contacts WHERE contact_id = $1', [firm.id]);
    expect(rows[0].n).toBe(0);
    const kept = await getCase(c.id);
    expect(kept).not.toBeNull();
    expect(kept?.clientContactId).toBeNull();
    expect((await getContact(dana.id))?.organisationId).toBeNull();
    expect(await listCasesForContact(firm.id)).toEqual([]);
  });

  it('clears the contact in other tables that point at it', async () => {
    const dana = await createContact({ name: 'Dana' });
    const c = await newCase('A');
    await db.execute('UPDATE cases SET client_contact_id = $1 WHERE id = $2', [dana.id, c.id]);
    await deleteContact(dana.id);
    const rows = await db.select<{ client_contact_id: number | null }>('SELECT client_contact_id FROM cases WHERE id = $1', [c.id]);
    expect(rows).toEqual([{ client_contact_id: null }]);
  });
});

describe('contact rules', () => {
  it('rejects an organization that belongs to an organization', async () => {
    const firm = await createContact({ name: 'Firm', kind: 'organisation' });
    expect(contactProblems(values({ kind: 'organisation', name: 'Sub', organisationId: firm.id }), null).organisationId).toBe(
      'An organization cannot belong to another organization.',
    );
    await expect(saveContact(null, values({ kind: 'organisation', name: 'Sub', organisationId: firm.id }))).rejects.toThrow(
      'An organization cannot belong to another organization.',
    );
    const sub = await createContact({ name: 'Sub', kind: 'organisation' });
    await expect(saveContact(sub.id, values({ kind: 'organisation', name: 'Sub', organisationId: firm.id }))).rejects.toThrow(
      /cannot belong to another organization/,
    );
    expect((await getContact(sub.id))?.organisationId).toBeNull();
  });

  it('rejects a contact being its own organization', async () => {
    const firm = await createContact({ name: 'Firm', kind: 'organisation' });
    await expect(saveContact(firm.id, values({ kind: 'person', name: 'Firm', organisationId: firm.id }))).rejects.toThrow(
      'A contact cannot be its own organization.',
    );
    await expect(saveContact(firm.id, values({ kind: 'organisation', name: 'Firm', organisationId: firm.id }))).rejects.toThrow(
      'A contact cannot be its own organization.',
    );
  });

  it('will not turn an organization that has people into a person', async () => {
    const firm = await createContact({ name: 'Firm', kind: 'organisation' });
    await createContact({ name: 'Dana', organisationId: firm.id });
    await expect(saveContact(firm.id, values({ kind: 'person', name: 'Firm' }))).rejects.toThrow(/1 person belongs/);
    expect((await getContact(firm.id))?.kind).toBe('organisation');
  });

  it('creates and updates a valid contact, with a person in an organization', async () => {
    const firm = await createContact({ name: 'Firm', kind: 'organisation' });
    const dana = await saveContact(null, values({ organisationId: firm.id, isClient: true }));
    expect(dana).toMatchObject({ organisationName: 'Firm', isClient: true });
    const updated = await saveContact(dana.id, values({ name: 'Dana W', organisationId: null }));
    expect(updated).toMatchObject({ name: 'Dana W', organisationId: null });
  });

  it('reports blank, over-long and malformed input by field', async () => {
    const problems = contactProblems(
      values({ name: '  ', email: 'not-an-email', notes: 'x'.repeat(5001), role: 'r'.repeat(101) }),
      null,
    );
    expect(Object.keys(problems).sort()).toEqual(['email', 'name', 'notes', 'role']);
    expect(problems.name).toBe('Enter a name for the contact.');
    expect(contactProblems(values({ email: 'dana@example.com' }), null)).toEqual({});
    await expect(saveContact(null, values({ name: '' }))).rejects.toThrow('Enter a name for the contact.');
  });

  it('says so when the contact being edited was deleted meanwhile', async () => {
    const dana = await createContact({ name: 'Dana' });
    await deleteContact(dana.id);
    await expect(saveContact(dana.id, values())).rejects.toThrow('This contact no longer exists.');
  });
});

describe('adding a person at an organization', () => {
  it('links the new contact through the address, and reads only a plain id back', () => {
    expect(addPersonPath(7)).toBe('/contacts/new?organisation=7');
    expect(presetOrganisationId('7')).toBe(7);
    for (const value of [null, '', '0', '-3', '2.5', '7a', ' 7', '99999999999999999999']) {
      expect(presetOrganisationId(value)).toBeNull();
    }
  });
});

describe('the website a contact form can save', () => {
  it('takes a web address with or without https://, or nothing', () => {
    expect(contactProblems(values({ website: 'www.example.com' }), null)).toEqual({});
    expect(contactProblems(values({ website: 'https://records.example.com/search' }), null)).toEqual({});
    expect(contactProblems(values({ website: '' }), null)).toEqual({});
  });

  it('refuses what cannot be opened as a website', () => {
    for (const website of ['not a site', 'file:///C:/x.exe', 'mailto:dana@example.com']) {
      expect(contactProblems(values({ website }), null).website).toBe(
        'This does not look like a website address. Type it as it appears in the browser, like www.example.com.',
      );
    }
  });

  it('takes an international name, and refuses at save what the shell would refuse to open', () => {
    expect(contactProblems(values({ website: 'bücher.example.com' }), null)).toEqual({});
    for (const website of ['https://example.com/a|b', 'https://dana:secret@example.com', `https://example.com/${'é'.repeat(400)}`]) {
      expect(contactProblems(values({ website }), null).website, website).toBe(
        'This does not look like a website address. Type it as it appears in the browser, like www.example.com.',
      );
    }
  });

  it('saves a pasted address without its invisible characters or the spaces around it', async () => {
    const saved = await saveContact(null, values({ website: ' \u200bwww.example.com/a,b\ufeff ' }));
    expect((await getContact(saved.id))?.website).toBe('www.example.com/a,b');
  });

  it('saves the categories with the contact', async () => {
    const saved = await saveContact(null, values({ website: 'www.example.com', categories: ['subject'] }));
    expect(await getContact(saved.id)).toMatchObject({ website: 'www.example.com', categories: ['subject'] });
  });
});
