import { beforeEach, describe, expect, it } from 'vitest';

import { createCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import { addCaseContact, listCaseContacts } from '../contacts/repo';
import { casePeople } from './people';

beforeEach(async () => {
  await createTestDb();
});

describe('casePeople', () => {
  it('offers each person on the case once, in name order, with every way they are involved', async () => {
    const record = await createCase({ title: 'Harlow v. Brennan Logistics', folderPath: 'Z:\\Cases\\Harlow' });
    const other = await createCase({ title: 'Other case', folderPath: 'Z:\\Cases\\Other' });
    const dana = await createContact({ name: 'Dana Ruiz', address: '19 Birch Lane, Folsom, CA 95630' });
    const martin = await createContact({ name: 'Martin Okafor' });
    const elsewhere = await createContact({ name: 'Alex Moreno' });
    await addCaseContact({ caseId: record.id, contactId: martin.id, relationship: 'witness', notes: '' });
    await addCaseContact({ caseId: record.id, contactId: dana.id, relationship: 'subject', notes: '' });
    await addCaseContact({ caseId: record.id, contactId: dana.id, relationship: 'opposing_party', notes: '' });
    await addCaseContact({ caseId: other.id, contactId: elsewhere.id, relationship: 'witness', notes: '' });

    expect(casePeople(await listCaseContacts(record.id))).toEqual([
      { contactId: dana.id, name: 'Dana Ruiz', involvement: 'Subject, Opposing party' },
      { contactId: martin.id, name: 'Martin Okafor', involvement: 'Witness' },
    ]);
    expect(casePeople(await listCaseContacts(9999))).toEqual([]);
  });
});
