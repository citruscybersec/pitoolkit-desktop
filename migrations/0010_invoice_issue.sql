-- The full invoice text exactly as it stood when the invoice was marked as sent.
-- Empty for a draft, and for an invoice sent before this column existed.
ALTER TABLE invoices ADD COLUMN issued_text TEXT NOT NULL DEFAULT '';
-- Local date-time (YYYY-MM-DDTHH:MM) the invoice was voided; NULL if it has not been.
ALTER TABLE invoices ADD COLUMN voided_at TEXT;
