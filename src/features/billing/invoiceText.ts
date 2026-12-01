// The invoice as plain text, for pasting into an email.
//
// It holds what an attorney needs to pay it and nothing more: the business
// details from Settings, who it is for, the number and dates, each line
// with its amount, and the total. No tax, terms or legal wording.
//
// A draft's text is built fresh each time. When an invoice is marked as sent,
// its text is built once more and stored with it (`issued_text`); from then
// on copying it gives that stored text (see `loadInvoiceText` in repo.ts).

import { formatDate, formatMinutes, formatMoney } from '../../lib/format';
import {
  BUSINESS_ADDRESS,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  BUSINESS_PHONE,
  INVESTIGATOR_NAME,
  LICENSE_NUMBER,
  getSetting,
} from '../../lib/settings';
import { getCase } from '../../shared/cases';
import { getContact } from '../../shared/contacts';
import type { InvoiceDetail } from './repo';

export interface BusinessDetails {
  businessName: string;
  investigatorName: string;
  licenseNumber: string;
  address: string;
  phone: string;
  email: string;
}

export interface InvoiceTextContext {
  business: BusinessDetails;
  caseTitle: string;
  /** The client's own reference for the case, if any. */
  clientReference: string;
  /** The bill-to contact's postal address, if the invoice is linked to a contact that has one. */
  billToAddress: string;
}

/** Splits typed multi-line text into its non-blank lines. */
const linesOf = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** The time line's working: `3 h 15 min at $85.00 an hour`. */
export function timeWorking(minutes: number, rateCents: number): string {
  return `${formatMinutes(minutes)} at ${formatMoney(rateCents)} an hour`;
}

export function buildInvoiceText(detail: InvoiceDetail, context: InvoiceTextContext): string {
  const { invoice } = detail;
  const { business } = context;
  const out: string[] = [];

  const header: string[] = [];
  if (business.businessName.trim() !== '') header.push(business.businessName.trim());
  const investigator = [
    business.investigatorName.trim(),
    business.licenseNumber.trim() !== '' ? `License no. ${business.licenseNumber.trim()}` : '',
  ].filter((part) => part !== '');
  if (investigator.length > 0) header.push(investigator.join(', '));
  header.push(...linesOf(business.address));
  if (business.phone.trim() !== '') header.push(`Phone: ${business.phone.trim()}`);
  if (business.email.trim() !== '') header.push(`Email: ${business.email.trim()}`);
  if (header.length > 0) out.push(...header, '');

  out.push(`Invoice ${invoice.number}`);
  if (invoice.status === 'void') out.push('This invoice has been voided.');
  out.push(`Invoice date: ${formatDate(invoice.issueDate)}`);
  if (invoice.dueDate) out.push(`Due date: ${formatDate(invoice.dueDate)}`);
  out.push('');

  out.push('Bill to:', invoice.billToName.trim() || '(not set)', ...linesOf(context.billToAddress), '');

  out.push(`Case: ${context.caseTitle}`);
  if (context.clientReference.trim() !== '') out.push(`Your reference: ${context.clientReference.trim()}`);
  out.push('');

  if (detail.time.length > 0) {
    out.push('Time');
    for (const entry of detail.time) {
      out.push(
        `- ${formatDate(entry.workDate)}, ${oneLine(entry.description)}: ${timeWorking(entry.minutes, entry.rateCents)} = ${formatMoney(entry.amountCents)}`,
      );
    }
    out.push('');
  }
  if (detail.expenses.length > 0) {
    out.push('Expenses');
    for (const expense of detail.expenses) {
      out.push(`- ${formatDate(expense.expenseDate)}, ${oneLine(expense.description)}: ${formatMoney(expense.amountCents)}`);
    }
    out.push('');
  }
  if (detail.serviceFees.length > 0) {
    out.push('Service of papers');
    for (const fee of detail.serviceFees) {
      // A job with no flat fee of its own but with extra fees has no "$0.00" line: its extra fees say which job they are for.
      if (fee.feeCents !== 0 || fee.extraFees.length === 0) out.push(`- Service on ${oneLine(fee.recipientName)}: ${formatMoney(fee.feeCents)}`);
      // Each extra fee is its own line, under the job's fee.
      for (const extra of fee.extraFees) {
        out.push(`- ${oneLine(extra.name)} (service on ${oneLine(fee.recipientName)}): ${formatMoney(extra.amountCents)}`);
      }
    }
    out.push('');
  }
  if (detail.lines.length > 0) {
    out.push('Other');
    for (const line of detail.lines) out.push(`- ${oneLine(line.description)}: ${formatMoney(line.amountCents)}`);
    out.push('');
  }

  out.push(`Total: ${formatMoney(invoice.totalCents)}`);
  if (invoice.status === 'paid' && invoice.paidAt) out.push(`Paid on ${formatDate(invoice.paidAt)}. Thank you.`);

  const notes = invoice.notes.trim();
  if (notes !== '') out.push('', notes);

  return `${out.join('\n')}\n`;
}

const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ').trim();

/**
 * Reads the business details, the case and the bill-to address as they are
 * now, and lays `detail` out as text. Used for a draft, and once, just before
 * an invoice is marked as sent, to make the text that is then stored with it.
 */
export async function composeInvoiceText(detail: InvoiceDetail): Promise<string> {
  const [businessName, investigatorName, licenseNumber, address, phone, email, record, contact] = await Promise.all([
    getSetting(BUSINESS_NAME),
    getSetting(INVESTIGATOR_NAME),
    getSetting(LICENSE_NUMBER),
    getSetting(BUSINESS_ADDRESS),
    getSetting(BUSINESS_PHONE),
    getSetting(BUSINESS_EMAIL),
    getCase(detail.invoice.caseId),
    detail.invoice.billToContactId !== null ? getContact(detail.invoice.billToContactId) : Promise.resolve(null),
  ]);
  return buildInvoiceText(detail, {
    business: {
      businessName: businessName ?? '',
      investigatorName: investigatorName ?? '',
      licenseNumber: licenseNumber ?? '',
      address: address ?? '',
      phone: phone ?? '',
      email: email ?? '',
    },
    caseTitle: record?.title ?? detail.invoice.caseTitle,
    clientReference: record?.clientReference ?? '',
    billToAddress: contact?.address ?? '',
  });
}
