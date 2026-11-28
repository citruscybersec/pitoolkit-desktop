import { beforeEach, describe, expect, it } from 'vitest';

import { formatDate } from '../../lib/format';
import {
  BUSINESS_ADDRESS,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  BUSINESS_PHONE,
  INVESTIGATOR_NAME,
  LICENSE_NUMBER,
  setSetting,
} from '../../lib/settings';
import { createCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import type { Db } from '../../lib/db';
import {
  addInvoiceLine,
  createExpense,
  createInvoice,
  createTimeEntry,
  getInvoice,
  loadInvoiceText,
  markInvoicePaid,
  markInvoiceSent,
  updateInvoiceDetails,
  voidInvoice,
} from './repo';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

async function sampleInvoice() {
  const client = await createContact({
    name: 'Marlow & Pierce LLP',
    kind: 'organisation',
    isClient: true,
    address: '1200 K Street, Suite 400\nSacramento, CA 95814',
  });
  const record = await createCase({
    title: 'Harlow v. Brennan Logistics',
    folderPath: 'C:\\Cases\\Harlow',
    clientContactId: client.id,
    clientReference: 'MP-2026-118',
  });
  const time = await createTimeEntry(record.id, {
    workDate: '2026-11-20',
    minutes: 195,
    description: 'Surveillance at the subject’s home',
    rateCents: 8500,
    billable: true,
  });
  const cost = await createExpense(record.id, { expenseDate: '2026-11-21', description: 'Parking', amountCents: 1200, billable: true });
  const job = await db.execute(
    `INSERT INTO service_jobs (case_id, recipient_name, status, fee_cents) VALUES ($1, 'Martin Okafor', 'served', 7500)`,
    [record.id],
  );
  const { invoiceId } = await createInvoice(record.id, { timeIds: [time.id], expenseIds: [cost.id], serviceJobIds: [job.lastInsertId] });
  await addInvoiceLine(invoiceId, { description: 'Courtesy discount', amountCents: -2500 });
  const invoice = (await getInvoice(invoiceId))!;
  await updateInvoiceDetails(invoiceId, { ...invoice, issueDate: '2026-11-27', dueDate: '2026-12-27', notes: 'Thank you for your business.' });
  return invoiceId;
}

describe('the invoice as text', () => {
  it('lays out the business, bill-to, number, dates, every line and the total', async () => {
    await setSetting(BUSINESS_NAME, 'Northgate Investigations');
    await setSetting(INVESTIGATOR_NAME, 'Sam Reyes');
    await setSetting(LICENSE_NUMBER, 'PI 28811');
    await setSetting(BUSINESS_ADDRESS, '400 Capitol Mall\nSacramento, CA 95814');
    await setSetting(BUSINESS_PHONE, '(916) 555-0100');
    await setSetting(BUSINESS_EMAIL, 'sam@northgate.example');
    const invoiceId = await sampleInvoice();

    expect(await loadInvoiceText(invoiceId)).toBe(
      [
        'Northgate Investigations',
        'Sam Reyes, License no. PI 28811',
        '400 Capitol Mall',
        'Sacramento, CA 95814',
        'Phone: (916) 555-0100',
        'Email: sam@northgate.example',
        '',
        'Invoice INV-1001',
        `Invoice date: ${formatDate('2026-11-27')}`,
        `Due date: ${formatDate('2026-12-27')}`,
        '',
        'Bill to:',
        'Marlow & Pierce LLP',
        '1200 K Street, Suite 400',
        'Sacramento, CA 95814',
        '',
        'Case: Harlow v. Brennan Logistics',
        'Your reference: MP-2026-118',
        '',
        'Time',
        `- ${formatDate('2026-11-20')}, Surveillance at the subject’s home: 3 h 15 min at $85.00 an hour = $276.25`,
        '',
        'Expenses',
        `- ${formatDate('2026-11-21')}, Parking: $12.00`,
        '',
        'Service of papers',
        '- Service on Martin Okafor: $75.00',
        '',
        'Other',
        '- Courtesy discount: -$25.00',
        '',
        'Total: $338.25',
        '',
        'Thank you for your business.',
        '',
      ].join('\n'),
    );
  });

  it('leaves out business details that are not set', async () => {
    const invoiceId = await sampleInvoice();
    const text = await loadInvoiceText(invoiceId);
    expect(text.startsWith('Invoice INV-1001\n')).toBe(true);
    expect(text).not.toMatch(/License|Phone|Email/);
  });

  it('copies a paid invoice exactly as it was sent', async () => {
    const invoiceId = await sampleInvoice();
    await markInvoiceSent(invoiceId);
    const sent = await loadInvoiceText(invoiceId);
    await markInvoicePaid(invoiceId, '2026-12-05');
    expect(await loadInvoiceText(invoiceId)).toBe(sent);
  });

  it('builds the text fresh, with the stored total, for an invoice sent before the text was stored', async () => {
    const invoiceId = await sampleInvoice();
    await markInvoiceSent(invoiceId);
    await markInvoicePaid(invoiceId, '2026-12-05');
    // As an invoice sent by an earlier version looks after the upgrade.
    await db.execute(`UPDATE invoices SET issued_text = '' WHERE id = $1`, [invoiceId]);
    await db.execute(`UPDATE service_jobs SET fee_cents = 1 WHERE invoice_id = $1`, [invoiceId]);
    const text = await loadInvoiceText(invoiceId);
    expect(text).toContain(`Total: $338.25\nPaid on ${formatDate('2026-12-05')}. Thank you.`);
  });

  it('copies the stored total of a sent invoice even if an item changed elsewhere afterwards', async () => {
    const invoiceId = await sampleInvoice();
    await markInvoiceSent(invoiceId);
    await db.execute(`UPDATE service_jobs SET fee_cents = 1 WHERE invoice_id = $1`, [invoiceId]);
    expect(await loadInvoiceText(invoiceId)).toContain('Total: $338.25');
  });

  it('is stored with the total when sent, and copies byte for byte the same after the contact and service job change', async () => {
    const invoiceId = await sampleInvoice();
    const draftText = await loadInvoiceText(invoiceId);
    await markInvoiceSent(invoiceId);
    const [row] = await db.select<{ issuedText: string; totalCents: number; status: string }>(
      'SELECT issued_text AS issuedText, total_cents AS totalCents, status FROM invoices WHERE id = $1',
      [invoiceId],
    );
    expect(row).toEqual({ issuedText: draftText, totalCents: 33825, status: 'sent' });

    const invoice = (await getInvoice(invoiceId))!;
    await db.execute(`UPDATE contacts SET address = 'Moved to 9 New Road' WHERE id = $1`, [invoice.billToContactId]);
    await db.execute(`UPDATE service_jobs SET recipient_name = 'Someone Else' WHERE invoice_id = $1`, [invoiceId]);
    await setSetting(BUSINESS_NAME, 'A new business name');
    const copied = await loadInvoiceText(invoiceId);
    expect(copied).toBe(draftText);
    expect(copied).toContain('Sacramento, CA 95814');
    expect(copied).toContain('Service on Martin Okafor');
  });

  it('copies a voided invoice exactly as it was sent, whether or not its items were put back', async () => {
    for (const outcome of ['release', 'keep'] as const) {
      db = await createTestDb();
      const invoiceId = await sampleInvoice();
      await markInvoiceSent(invoiceId);
      const sent = await loadInvoiceText(invoiceId);
      await voidInvoice(invoiceId, outcome);
      expect(await loadInvoiceText(invoiceId)).toBe(sent);
    }
  });

  it('says so when the invoice is gone', async () => {
    await expect(loadInvoiceText(12345)).rejects.toThrow(/no longer exists/);
  });
});
