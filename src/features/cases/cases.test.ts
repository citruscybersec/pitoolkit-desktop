import { beforeEach, describe, expect, it } from 'vitest';

import { createCase, getCase, listCases, updateCase, type CaseRecord } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import { closedAtFor, closedText, hasStructuredJurisdiction, jurisdictionText, openedText } from './caseRules';

beforeEach(async () => {
  await createTestDb();
});

describe('case list search and status filter', () => {
  beforeEach(async () => {
    const firm = await createContact({ name: 'Marlow & Pierce LLP', isClient: true });
    await createCase({ title: 'Harlow v. Brennan', folderPath: 'Z:\\1', clientContactId: firm.id, courtCaseNumber: 'CV-2026-0042' });
    await createCase({ title: 'Estate of Gray', folderPath: 'Z:\\2', client: 'Old Test Client', status: 'on_hold' });
    await createCase({ title: 'Background check', folderPath: 'Z:\\3', status: 'closed', courtCaseNumber: 'CV-2025-0007' });
  });

  const titles = async (filter: Parameters<typeof listCases>[0]) => (await listCases(filter)).map((c) => c.title).sort();

  it('filters by status', async () => {
    expect(await titles({ status: 'open' })).toEqual(['Harlow v. Brennan']);
    expect(await titles({ status: 'on_hold' })).toEqual(['Estate of Gray']);
    expect(await titles({ status: 'closed' })).toEqual(['Background check']);
    expect(await titles({ status: 'all' })).toHaveLength(3);
  });

  it('searches title, linked client name, old free-text client and court case number', async () => {
    expect(await titles({ status: 'all', search: 'estate' })).toEqual(['Estate of Gray']);
    expect(await titles({ status: 'all', search: 'marlow' })).toEqual(['Harlow v. Brennan']);
    expect(await titles({ status: 'all', search: 'old test' })).toEqual(['Estate of Gray']);
    expect(await titles({ status: 'all', search: 'CV-2025' })).toEqual(['Background check']);
  });

  it('combines search with status and treats % literally', async () => {
    expect(await titles({ status: 'open', search: 'CV-2025' })).toEqual([]);
    expect(await titles({ status: 'all', search: '%' })).toEqual([]);
  });
});

describe('closing and reopening', () => {
  const at = new Date(2026, 10, 27, 9, 30);

  it('sets closedAt when closing and clears it when reopening', async () => {
    const created = await createCase({ title: 'C', folderPath: 'Z:\\C' });
    expect(closedAtFor(created, 'open', at)).toBeUndefined();
    const closedAt = closedAtFor(created, 'closed', at);
    expect(closedAt).toBe('2026-11-27T09:30');

    const closed = await updateCase(created.id, { status: 'closed', closedAt });
    expect(closed).toMatchObject({ status: 'closed', closedAt: '2026-11-27T09:30' });

    // Saving the dialog again without changing the status keeps the first closing time.
    expect(closedAtFor(closed, 'closed', new Date(2027, 0, 1))).toBeUndefined();

    const reopened = await updateCase(created.id, { status: 'open', closedAt: closedAtFor(closed, 'open', at) });
    expect(reopened).toMatchObject({ status: 'open', closedAt: null });
    expect((await getCase(created.id))?.closedAt).toBeNull();
  });

  it('moving a closed case to on hold also clears the closing time', () => {
    const closed = { status: 'closed', closedAt: '2026-11-27T09:30' } as CaseRecord;
    expect(closedAtFor(closed, 'on_hold', at)).toBeNull();
  });
});

describe('cases from the earlier test build', () => {
  it('shows the old jurisdiction until the new fields are used', async () => {
    const old = await createCase({ title: 'Old', folderPath: 'Z:\\O', client: 'Smith Law', jurisdiction: 'Kings County' });
    expect(hasStructuredJurisdiction(old)).toBe(false);
    expect(jurisdictionText(old)).toBe('Kings County');
    const updated = await updateCase(old.id, { jurisState: 'NY', jurisCourt: 'Supreme Court' });
    expect(jurisdictionText(updated)).toBe('Supreme Court, NY');
  });

  it('keeps the old client and jurisdiction when the edit form saves its fields', async () => {
    const old = await createCase({ title: 'Old', folderPath: 'Z:\\O', client: 'Smith Law', jurisdiction: 'Kings County' });
    // Exactly the fields EditCaseDialog sends: it never includes client or jurisdiction.
    const saved = await updateCase(old.id, {
      title: 'Old renamed',
      status: 'open',
      summary: 's',
      caseType: 'general',
      clientContactId: null,
      clientReference: '',
      jurisState: '',
      jurisCounty: '',
      jurisCourt: '',
      courtCaseNumber: '',
      dueDate: '',
      closedAt: closedAtFor(old, 'open'),
    });
    expect(saved).toMatchObject({ client: 'Smith Law', jurisdiction: 'Kings County', title: 'Old renamed', dueDate: null });
  });
});

describe('openedText and closedText', () => {
  it('says Opened for a case made here, and Added for one entered after it had closed', () => {
    expect(openedText({ createdAt: '2026-11-27 18:00:00', closedAt: null }).label).toBe('Opened');
    // Closed later than it was made, even on the same day: opened here.
    expect(openedText({ createdAt: '2026-11-27 18:00:00', closedAt: '2026-11-30T09:00' }).label).toBe('Opened');
    expect(openedText({ createdAt: '2026-11-20 12:00:00', closedAt: '2026-11-20T23:00' }).label).toBe('Opened');
    // Closed in 2023, entered in 2026.
    const added = openedText({ createdAt: '2026-11-27 18:00:00', closedAt: '2023-03-02T00:00' });
    expect(added.label).toBe('Added');
    expect(added.date).toContain('2026');
  });

  it('shows only the date for a case added as closed, and the time for one closed here', () => {
    expect(closedText('2023-03-02T00:00')).not.toMatch(/12:00|00:00/);
    expect(closedText('2023-03-02T00:00')).toContain('2023');
    expect(closedText('2026-11-27T14:05')).toMatch(/2:05|14:05/);
  });
});
