// Small pieces the billing screens share.

import type { ReactNode } from 'react';

import { Link } from '../../app/router';
import { Badge, type BadgeTone } from '../../ui';
import { INVOICE_STATUS_LABELS, isLocked, type InvoiceLink, type InvoiceStatus } from './repo';

const STATUS_TONES: Record<InvoiceStatus, BadgeTone> = {
  draft: 'neutral',
  sent: 'accent',
  paid: 'success',
  void: 'danger',
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return <Badge tone={STATUS_TONES[status]}>{INVOICE_STATUS_LABELS[status]}</Badge>;
}

export const invoicePath = (invoiceId: number) => `/billing/invoices/${invoiceId}`;

/**
 * Where an item is in invoicing, in words that cannot be mistaken for the
 * "Billable" tick box (which only says the work can be charged): not
 * invoiced yet, on a draft, invoiced and sent or paid, left on a voided
 * invoice, or not billable at all. `number` is the invoice's number, shown
 * between `before` and `after`.
 */
export function invoicingWords(item: InvoiceLink, billable = true): { before: string; number: string | null; after: string } {
  if (item.invoiceId === null) return { before: billable ? 'Not invoiced yet' : 'Not billable', number: null, after: '' };
  const number = item.invoiceNumber ?? 'an invoice';
  switch (item.invoiceStatus) {
    case 'draft':
      return { before: 'On draft ', number, after: '' };
    case 'sent':
      return { before: 'Invoiced: ', number, after: ', sent' };
    case 'paid':
      return { before: 'Invoiced: ', number, after: ', paid' };
    case 'void':
      return { before: 'Left on voided ', number, after: '' };
    default:
      return { before: 'On ', number, after: '' };
  }
}

/** Where an item is in invoicing (see `invoicingWords`), with a link to its invoice. */
export function ItemBillingCell({ item, billable = true }: { item: InvoiceLink; billable?: boolean }) {
  const words = invoicingWords(item, billable);
  if (item.invoiceId === null) {
    return billable ? <Badge tone="warning">{words.before}</Badge> : <span className="muted">{words.before}</span>;
  }
  return (
    <span className="billing-item-status">
      {words.before}
      <Link to={invoicePath(item.invoiceId)} className="link">
        {words.number}
      </Link>
      {words.after}
    </span>
  );
}

/** The row actions for an item, or why there are none. */
export function ItemActions({ item, label, onEdit, onDelete }: { item: InvoiceLink; label: string; onEdit: () => void; onDelete: () => void }) {
  if (isLocked(item)) {
    return (
      <span className="muted billing-locked">
        {item.invoiceStatus === 'void' ? 'Locked: left on a voided invoice' : 'Locked: the invoice has been sent'}
      </span>
    );
  }
  return (
    <span className="billing-row-actions">
      <button type="button" className="link" onClick={onEdit} aria-label={`Edit ${label}`}>
        Edit
      </button>
      <button type="button" className="link" onClick={onDelete} aria-label={`Delete ${label}`}>
        Delete
      </button>
    </span>
  );
}

export function Stat({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="billing-stat">
      <dt className="caps">{label}</dt>
      <dd>
        <span className="billing-stat-value">{value}</span>
        {detail && <span className="billing-stat-detail muted">{detail}</span>}
      </dd>
    </div>
  );
}
