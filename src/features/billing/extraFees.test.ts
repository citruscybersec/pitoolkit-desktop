// Extra fees on a service job, as billing sees them: each its own line under
// the job's fee, on and off an invoice with its job, and the totals on the
// job, the case's billing tab and the invoice always agree.

import { beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../lib/db';
import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { cancelJob, createJob, deleteJob, getJob, updateJob } from '../service/repo';
import type { JobInput } from '../service/rules';
import { prepareInvoice } from '../documents/data';
import {
  createInvoice,
  deleteDraftInvoice,
  getCaseBillingTotals,
  getInvoiceDetail,
  getInvoiceDetailsForCase,
  itemCount,
  listServiceFees,
  listUnbilledByCase,
  loadInvoiceText,
  markInvoiceSent,
  releaseVoidedInvoiceItems,
  removeItemFromDraft,
  voidInvoice,
} from './repo';

let db: Db;
let caseId: number;

const job = (extra: Partial<JobInput> = {}): JobInput => ({
  recipientName: 'Marcus Delaney',
  recipientContactId: null,
  documents: 'Deposition subpoena',
  serviceAddress: '48 Orchard Lane, Elk Grove, CA 95624',
  deadline: null,
  courtDate: null,
  instructions: '',
  feeCents: 7500,
  extraFees: [
    { name: 'Out of county', amountCents: 2500 },
    { name: 'Rush', amountCents: 4000 },
  ],
  ...extra,
});

beforeEach(async () => {
  db = await createTestDb();
  caseId = (await createCase({ title: 'Harlow v. Brennan Logistics', client: 'Marlow & Pierce LLP', folderPath: 'C:\\Cases\\Harlow' })).id;
});

/** The Word invoice's lines and total, as the template is given them. */
async function wordInvoice(invoiceId: number) {
  const { data } = await prepareInvoice(invoiceId);
  return { total: data.total, lines: (data.lines as { description: string; rate: string; amount: string }[]).map(({ description, rate, amount }) => [description, rate, amount]) };
}

/** The job's total, the case's billing figures and, if it is on one, the invoice's total, side by side. */
async function figures(jobId: number) {
  const saved = (await getJob(jobId))!;
  const fee = (await listServiceFees(caseId)).find((row) => row.id === jobId);
  const totals = await getCaseBillingTotals(caseId);
  const unbilled = (await listUnbilledByCase()).find((row) => row.caseId === caseId);
  const invoice = saved.invoiceId === null ? null : await getInvoiceDetail(saved.invoiceId);
  return {
    job: saved.feeCents + saved.extraFees.reduce((sum, extra) => sum + extra.amountCents, 0),
    billingTab: fee?.totalCents ?? null,
    unbilledOnCase: totals.unbilledServiceCents,
    unbilledOnBilling: unbilled?.serviceCents ?? 0,
    draftOnCase: totals.draftCents,
    invoice: invoice?.invoice.totalCents ?? null,
  };
}

describe('extra fees on a service job', () => {
  it('are kept in order, changed, added to and taken away from with the job', async () => {
    const created = await createJob(caseId, job());
    expect(created.extraFees.map(({ name, amountCents }) => [name, amountCents])).toEqual([
      ['Out of county', 2500],
      ['Rush', 4000],
    ]);
    const [county, rush] = created.extraFees;
    const changed = await updateJob(created.id, job({
      extraFees: [
        { id: rush.id, name: 'Rush, same day', amountCents: 5000 },
        { name: 'Additional address', amountCents: 1500 },
        { id: county.id, name: 'Out of county', amountCents: 2500 },
      ],
    }));
    expect(changed.extraFees.map(({ id, name, amountCents }) => [id === rush.id || id === county.id ? id : 'new', name, amountCents])).toEqual([
      [rush.id, 'Rush, same day', 5000],
      ['new', 'Additional address', 1500],
      [county.id, 'Out of county', 2500],
    ]);
    expect((await updateJob(created.id, job({ extraFees: [] }))).extraFees).toEqual([]);
    // Left out: kept as they are.
    await updateJob(created.id, job({ extraFees: [{ name: 'Rush', amountCents: 4000 }] }));
    const { extraFees: _ignored, ...withoutFees } = job();
    expect((await updateJob(created.id, withoutFees)).extraFees.map((fee) => fee.name)).toEqual(['Rush']);
    await deleteJob(created.id);
    const [{ n }] = await db.select<{ n: number }>('SELECT count(*) AS n FROM service_job_fees');
    expect(n).toBe(0);
  });

  it('refuse a fee with no name or no amount, and save nothing', async () => {
    await expect(createJob(caseId, job({ extraFees: [{ name: ' ', amountCents: 2500 }] }))).rejects.toThrow(
      'Enter a name for the extra fee, for example “Out of county”.',
    );
    await expect(createJob(caseId, job({ extraFees: [{ name: 'Rush', amountCents: 0 }, { name: 'Out of county', amountCents: 2500 }] }))).rejects.toThrow(
      'Enter the amount of extra fee 1 in dollars and cents, like 25.00. It must be more than zero.',
    );
    const [{ n }] = await db.select<{ n: number }>('SELECT count(*) AS n FROM service_jobs');
    expect(n).toBe(0);
  });

  it('agree on the job, the case’s billing tab and the invoice, before and after invoicing', async () => {
    const created = await createJob(caseId, job());
    expect(await figures(created.id)).toEqual({ job: 14000, billingTab: 14000, unbilledOnCase: 14000, unbilledOnBilling: 14000, draftOnCase: 0, invoice: null });

    const { invoiceId } = await createInvoice(caseId, { timeIds: [], expenseIds: [], serviceJobIds: [created.id] });
    expect(await figures(created.id)).toEqual({ job: 14000, billingTab: 14000, unbilledOnCase: 0, unbilledOnBilling: 0, draftOnCase: 14000, invoice: 14000 });
    const detail = (await getInvoiceDetail(invoiceId))!;
    expect(itemCount(detail)).toBe(3);
    expect(detail.serviceFees[0]).toMatchObject({ feeCents: 7500, totalCents: 14000 });
    expect((await getInvoiceDetailsForCase(caseId)).get(invoiceId)?.invoice.totalCents).toBe(14000);

    // Each extra fee is its own line, under the job's fee.
    const text = await loadInvoiceText(invoiceId);
    expect(text).toContain('- Service on Marcus Delaney: $75.00\n- Out of county (service on Marcus Delaney): $25.00\n- Rush (service on Marcus Delaney): $40.00');
    expect(text).toContain('Total: $140.00');
    // And the Word invoice: the same lines, the same total.
    expect(await wordInvoice(invoiceId)).toEqual({
      total: '$140.00',
      lines: [
        ['Service of papers on Marcus Delaney', 'Flat fee', '$75.00'],
        ['Out of county (service on Marcus Delaney)', 'Extra fee', '$25.00'],
        ['Rush (service on Marcus Delaney)', 'Extra fee', '$40.00'],
      ],
    });

    const sent = await markInvoiceSent(invoiceId);
    expect(sent.totalCents).toBe(14000);
    expect((await wordInvoice(invoiceId)).total).toBe('$140.00');
    expect((await getInvoiceDetail(invoiceId))?.itemsDisagree).toBe(false);
  });

  it('cannot change while the job is on an invoice, draft or sent; nothing else is saved either', async () => {
    const created = await createJob(caseId, job());
    const { invoiceId } = await createInvoice(caseId, { timeIds: [], expenseIds: [], serviceJobIds: [created.id] });
    await expect(updateJob(created.id, job({ instructions: 'Evenings', extraFees: [{ name: 'Rush', amountCents: 4000 }] }))).rejects.toThrow(
      'This job is on invoice INV-1001, so its extra fees cannot be changed: they are printed on the invoice. While the invoice is a draft, you can take the job off it and then change them. None of your changes were saved.',
    );
    expect((await getJob(created.id))?.instructions).toBe('');
    // The same fees, sent back unchanged, are fine.
    const saved = (await getJob(created.id))!;
    const same = saved.extraFees.map(({ id, name, amountCents }) => ({ id, name, amountCents }));
    expect((await updateJob(created.id, job({ instructions: 'Evenings', extraFees: same }))).instructions).toBe('Evenings');

    // Taken off the draft, the job and its extra fees are not invoiced yet again, and can change.
    await removeItemFromDraft(invoiceId, 'service', created.id);
    expect(await figures(created.id)).toMatchObject({ unbilledOnCase: 14000, draftOnCase: 0 });
    expect((await updateJob(created.id, job({ extraFees: [{ name: 'Rush', amountCents: 4000 }] }))).extraFees).toHaveLength(1);
    expect(await figures(created.id)).toMatchObject({ job: 11500, billingTab: 11500, unbilledOnCase: 11500 });
  });

  it('go back to not invoiced with their job when a draft is deleted or a sent invoice is voided', async () => {
    const created = await createJob(caseId, job());
    const first = await createInvoice(caseId, { timeIds: [], expenseIds: [], serviceJobIds: [created.id] });
    await deleteDraftInvoice(first.invoiceId);
    expect(await figures(created.id)).toMatchObject({ unbilledOnCase: 14000, invoice: null });

    const second = await createInvoice(caseId, { timeIds: [], expenseIds: [], serviceJobIds: [created.id] });
    await markInvoiceSent(second.invoiceId);
    const kept = await voidInvoice(second.invoiceId, 'keep');
    expect(kept.invoice.totalCents).toBe(14000);
    expect(await figures(created.id)).toMatchObject({ unbilledOnCase: 0, invoice: 14000 });
    await releaseVoidedInvoiceItems(second.invoiceId);
    expect(await figures(created.id)).toMatchObject({ unbilledOnCase: 14000, invoice: null });
  });

  it('make a job with no flat fee billable, and leave a cancelled job unbillable', async () => {
    const noFee = await createJob(caseId, job({ feeCents: 0, extraFees: [{ name: 'Out of county', amountCents: 2500 }] }));
    expect(await figures(noFee.id)).toMatchObject({ billingTab: 2500, unbilledOnCase: 2500 });
    const cancelled = await createJob(caseId, job({ recipientName: 'Ana Ruiz' }));
    await cancelJob(cancelled.id, 'Withdrawn by the client');
    expect((await getCaseBillingTotals(caseId)).unbilledServiceCents).toBe(2500);
    const result = await createInvoice(caseId, { timeIds: [], expenseIds: [], serviceJobIds: [noFee.id, cancelled.id] });
    expect(result.added).toBe(1);
    expect(result.notAdded.map((item) => item.reason)).toEqual(['The service fee for Ana Ruiz was left off: the job was cancelled.']);
    expect((await getInvoiceDetail(result.invoiceId))?.invoice.totalCents).toBe(2500);

    // No "$0.00" line for the job: its extra fee says which job it is for.
    const text = await loadInvoiceText(result.invoiceId);
    expect(text).not.toContain('$0.00');
    expect(text).toContain('Service of papers\n- Out of county (service on Marcus Delaney): $25.00\n');
    expect(text).toContain('Total: $25.00');
    expect(await wordInvoice(result.invoiceId)).toEqual({
      total: '$25.00',
      lines: [['Out of county (service on Marcus Delaney)', 'Extra fee', '$25.00']],
    });
    const sent = await markInvoiceSent(result.invoiceId);
    expect(sent.totalCents).toBe(2500);
  });
});
