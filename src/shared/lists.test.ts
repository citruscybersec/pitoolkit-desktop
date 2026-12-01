// The lists screens read a page at a time, or only the columns they show:
// listCasePage, listCaseChoices, caseTitlesFor and listContactPage, checked
// against the full lists they stand in for.

import { beforeEach, describe, expect, it } from 'vitest';

import { createTestDb } from '../test/db';
import { caseTitlesFor, createCase, listCaseChoices, listCasePage, listCases, updateCase } from './cases';
import { createContact, listContactPage, listContacts } from './contacts';

beforeEach(async () => {
  await createTestDb();
});

async function someCases() {
  const firm = await createContact({ name: 'Ashdown Calder LLP', kind: 'organisation', isClient: true });
  const ids: number[] = [];
  for (let n = 1; n <= 7; n += 1) {
    const record = await createCase({
      title: n % 2 === 0 ? `Pemberton injury claim ${n}` : `Okonkwo records subpoena ${n}`,
      folderPath: `Z:\\Cases\\Case ${n}`,
      status: n === 3 ? 'closed' : n === 5 ? 'on_hold' : 'open',
      clientContactId: n <= 4 ? firm.id : null,
      client: n > 4 ? 'Typed client' : '',
      summary: 'A long summary that the list never needs. '.repeat(20),
    });
    ids.push(record.id);
  }
  return { firm, ids };
}

describe('listCasePage', () => {
  it('gives the newest cases first, no more than asked, and how many match in all', async () => {
    const { ids } = await someCases();
    const page = await listCasePage({ status: 'all' }, 3);
    expect(page.total).toBe(7);
    expect(page.rows.map((row) => row.id)).toEqual([...ids].reverse().slice(0, 3));
  });

  it('matches the full list for every filter and search', async () => {
    await someCases();
    for (const filter of [{ status: 'all' as const }, { status: 'open' as const }, { status: 'closed' as const }, { search: 'injury' }, { search: 'ashdown' }, { status: 'open' as const, search: 'subpoena' }]) {
      const all = await listCases(filter);
      const page = await listCasePage(filter, 100);
      expect(page.total).toBe(all.length);
      expect(page.rows.map((row) => row.id)).toEqual(all.map((record) => record.id));
    }
  });

  it('names the linked client, and keeps the typed client of older cases', async () => {
    const { firm } = await someCases();
    const rows = (await listCasePage({ status: 'all' }, 100)).rows;
    const linked = rows.find((row) => row.clientContactId === firm.id);
    expect(linked?.clientName).toBe('Ashdown Calder LLP');
    const typed = rows.find((row) => row.clientContactId === null);
    expect(typed?.clientName).toBeNull();
    expect(typed?.client).toBe('Typed client');
  });

  it('refuses a page of no rows', async () => {
    await expect(listCasePage({}, 0)).rejects.toThrow('Ask for at least one case.');
  });

  it('filters by case type and service as the full list does, and gives each row its services', async () => {
    const { ids } = await someCases();
    await updateCase(ids[0], { caseType: 'civil', services: ['locate', 'service_of_process'] });
    await updateCase(ids[1], { caseType: 'civil', services: ['surveillance'] });
    await updateCase(ids[2], { services: ['locate'] });
    for (const filter of [{ status: 'all' as const, caseType: 'civil' as const }, { status: 'all' as const, service: 'locate' as const }, { status: 'all' as const, caseType: 'not_set' as const, service: 'locate' as const }]) {
      const all = await listCases(filter);
      const page = await listCasePage(filter, 100);
      expect(page.total).toBe(all.length);
      expect(page.rows.map((row) => row.id)).toEqual(all.map((record) => record.id));
      expect(page.rows.map((row) => row.services)).toEqual(all.map((record) => record.services));
    }
    expect((await listCasePage({ status: 'all', service: 'locate' }, 100)).total).toBe(2);
  });
});

describe('listCaseChoices and caseTitlesFor', () => {
  it('list every case, newest first, with only its id, title, status and folder', async () => {
    const { ids } = await someCases();
    const choices = await listCaseChoices();
    expect(choices.map((c) => c.id)).toEqual([...ids].reverse());
    expect(Object.keys(choices[0]).sort()).toEqual(['folderPath', 'id', 'status', 'title']);
    expect((await listCaseChoices({ status: 'closed' })).map((c) => c.id)).toEqual([ids[2]]);
  });

  it('give the titles of the cases asked for, once each, and leave out ids with no case', async () => {
    const { ids } = await someCases();
    const titles = await caseTitlesFor([ids[1], ids[1], ids[4], 9999]);
    expect([...titles.entries()]).toEqual([
      [ids[1], 'Pemberton injury claim 2'],
      [ids[4], 'Okonkwo records subpoena 5'],
    ]);
    expect((await caseTitlesFor([])).size).toBe(0);
  });
});

describe('listContactPage', () => {
  it('gives contacts in name order, no more than asked, and how many match in all', async () => {
    for (const name of ['Wren Yardley', 'avery Brannigan', 'Marta Corvino', 'Blake Halvorsen']) await createContact({ name, email: `${name.split(' ')[0].toLowerCase()}@example.com` });
    const page = await listContactPage({}, 2);
    expect(page.total).toBe(4);
    expect(page.rows.map((row) => row.name)).toEqual(['avery Brannigan', 'Blake Halvorsen']);
    const all = await listContacts({ search: 'r' });
    const searched = await listContactPage({ search: 'r' }, 100);
    expect(searched.rows.map((row) => row.id)).toEqual(all.map((contact) => contact.id));
    expect(searched.total).toBe(all.length);
  });

  it('counts a match on the organization name the same way the list finds it', async () => {
    const org = await createContact({ name: 'Linden Quill Insurance', kind: 'organisation' });
    await createContact({ name: 'Henrik Faraday', organisationId: org.id });
    await createContact({ name: 'Ingrid Montague' });
    const page = await listContactPage({ search: 'quill' }, 100);
    expect(page.rows.map((row) => row.name)).toEqual(['Henrik Faraday', 'Linden Quill Insurance']);
    expect(page.total).toBe(2);
  });

  it('gives each person the id of their organization, so the list can link to it', async () => {
    const org = await createContact({ name: 'Linden Quill Insurance', kind: 'organisation' });
    await createContact({ name: 'Henrik Faraday', organisationId: org.id });
    const page = await listContactPage({ search: 'quill' }, 100);
    expect(page.rows.map((row) => [row.name, row.organisationId, row.organisationName])).toEqual([
      ['Henrik Faraday', org.id, 'Linden Quill Insurance'],
      ['Linden Quill Insurance', null, null],
    ]);
  });

  it('listContacts with a limit gives the first of the full list', async () => {
    for (const name of ['Casey Dunmore', 'Avery Eskildsen', 'Blake Fairbrook']) await createContact({ name });
    expect((await listContacts({}, 2)).map((c) => c.name)).toEqual(['Avery Eskildsen', 'Blake Fairbrook']);
  });
});
