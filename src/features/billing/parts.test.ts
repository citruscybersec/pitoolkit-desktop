import { describe, expect, it } from 'vitest';

import { invoicingWords } from './parts';

const text = (words: ReturnType<typeof invoicingWords>) => `${words.before}${words.number ?? ''}${words.after}`;

describe('invoicingWords', () => {
  it('says where an item is in invoicing, never “unbilled” next to “billable”', () => {
    const loose = { invoiceId: null, invoiceNumber: null, invoiceStatus: null };
    expect(text(invoicingWords(loose))).toBe('Not invoiced yet');
    expect(text(invoicingWords(loose, false))).toBe('Not billable');
    const on = (status: 'draft' | 'sent' | 'paid' | 'void') => ({ invoiceId: 4, invoiceNumber: 'INV-1003', invoiceStatus: status });
    expect(text(invoicingWords(on('draft')))).toBe('On draft INV-1003');
    expect(text(invoicingWords(on('sent')))).toBe('Invoiced: INV-1003, sent');
    expect(text(invoicingWords(on('paid')))).toBe('Invoiced: INV-1003, paid');
    expect(text(invoicingWords(on('void')))).toBe('Left on voided INV-1003');
    // The invoice decides, even for an item later marked not billable.
    expect(text(invoicingWords(on('sent'), false))).toBe('Invoiced: INV-1003, sent');
    for (const status of ['draft', 'sent', 'paid', 'void'] as const) {
      expect(text(invoicingWords(on(status))).toLowerCase()).not.toMatch(/unbilled|billable/);
    }
  });
});
