// Invoice numbers that differ only in capital letters are the same number (found in testing, November 2026).
import { beforeEach, expect, it } from 'vitest';

import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { INVOICE_NEXT_NUMBER, INVOICE_PREFIX, setSetting } from '../../lib/settings';
import { createInvoice, createTimeEntry, listInvoices, updateInvoiceDetails } from './repo';

beforeEach(async () => {
  await createTestDb();
});

it('two invoices cannot carry the same number written in a different case', async () => {
  const caseId = (await createCase({ title: 'Harlow v. Brennan', folderPath: 'Z:\\Cases\\Harlow' })).id;
  const entry = (n: number) =>
    createTimeEntry(caseId, { workDate: '2026-11-20', minutes: 60 + n, description: 'Surveillance', rateCents: 8500, billable: true });
  const a = await createInvoice(caseId, { timeIds: [(await entry(1)).id], expenseIds: [], serviceJobIds: [] });
  const b = await createInvoice(caseId, { timeIds: [(await entry(2)).id], expenseIds: [], serviceJobIds: [] });
  expect(a.number).toBe('INV-1001');
  const details = { issueDate: '2026-11-27', dueDate: null, billToContactId: null, billToName: 'Marlow & Pierce LLP', notes: '' };
  await expect(updateInvoiceDetails(b.invoiceId, { ...details, number: 'inv-1001' })).rejects.toThrow('already uses the number');
  expect((await listInvoices()).map((i) => i.number).sort()).toEqual(['INV-1001', 'INV-1002']);
  // Its own number in another case is not a clash.
  expect((await updateInvoiceDetails(b.invoiceId, { ...details, number: 'inv-1002' })).number).toBe('inv-1002');
});

it('a new draft skips a number already used with different capitals', async () => {
  const caseId = (await createCase({ title: 'Okafor', folderPath: 'Z:\\Cases\\Okafor' })).id;
  const entry = (n: number) =>
    createTimeEntry(caseId, { workDate: '2026-11-20', minutes: 30 + n, description: 'Research', rateCents: 8500, billable: true });
  const first = await createInvoice(caseId, { timeIds: [(await entry(1)).id], expenseIds: [], serviceJobIds: [] });
  expect(first.number).toBe('INV-1001');
  // The PI changes the prefix's capitals and sets the next number back.
  await setSetting(INVOICE_PREFIX, 'inv-');
  await setSetting(INVOICE_NEXT_NUMBER, '1001');
  const second = await createInvoice(caseId, { timeIds: [(await entry(2)).id], expenseIds: [], serviceJobIds: [] });
  expect(second.number).toBe('inv-1002');
});
