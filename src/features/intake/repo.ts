// The emails recorded against each case (`case_emails`).

import { getDb } from '../../lib/db';

export interface CaseEmail {
  id: number;
  caseId: number;
  /** The saved file's name inside the case folder. */
  fileName: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  /** Local `YYYY-MM-DDTHH:MM`, or `null` if the email did not say. */
  sentAt: string | null;
  /** The email the case was started from. */
  isIntake: boolean;
  /** UTC from SQLite, `YYYY-MM-DD HH:MM:SS`. */
  createdAt: string;
}

export interface NewCaseEmail {
  caseId: number;
  fileName: string;
  subject?: string;
  senderName?: string;
  senderEmail?: string;
  sentAt?: string | null;
}

type Row = Omit<CaseEmail, 'isIntake'> & { isIntake: number };

const SELECT = `SELECT id, case_id AS caseId, file_name AS fileName, subject, sender_name AS senderName,
  sender_email AS senderEmail, sent_at AS sentAt, is_intake AS isIntake, created_at AS createdAt
FROM case_emails`;

/** A case's emails: the intake email first, then newest sent first; emails with no date last. */
export async function listCaseEmails(caseId: number): Promise<CaseEmail[]> {
  const db = await getDb();
  const rows = await db.select<Row>(
    `${SELECT} WHERE case_id = $1 ORDER BY is_intake DESC, sent_at IS NULL, sent_at DESC, id DESC`,
    [caseId],
  );
  return rows.map((row) => ({ ...row, isIntake: row.isIntake === 1 }));
}

function checked(input: NewCaseEmail) {
  if (!Number.isSafeInteger(input.caseId)) throw new Error('The email must belong to a case.');
  const fileName = input.fileName.trim();
  if (fileName === '') throw new Error('The email has no file name.');
  const sentAt = input.sentAt ?? null;
  if (sentAt !== null && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(sentAt)) {
    throw new Error('The sent date must be a local date and time (YYYY-MM-DDTHH:MM).');
  }
  return [
    input.caseId,
    fileName,
    (input.subject ?? '').trim(),
    (input.senderName ?? '').trim(),
    (input.senderEmail ?? '').trim(),
    sentAt,
  ];
}

const INSERT = `INSERT INTO case_emails (case_id, file_name, subject, sender_name, sender_email, sent_at, is_intake)
VALUES ($1, $2, $3, $4, $5, $6, $7)`;

/**
 * Records the email a case was started from. If the same file is already
 * recorded on the case, that record is updated and marked as the intake email.
 */
export async function recordIntakeEmail(input: NewCaseEmail): Promise<void> {
  const db = await getDb();
  await db.execute(
    `${INSERT} ON CONFLICT (case_id, file_name) DO UPDATE SET subject = excluded.subject,
      sender_name = excluded.sender_name, sender_email = excluded.sender_email, sent_at = excluded.sent_at, is_intake = 1`,
    [...checked(input), 1],
  );
}

/**
 * Records an email saved into a case folder. Returns false, and changes
 * nothing, if that file is already recorded on the case.
 */
export async function recordCaseEmail(input: NewCaseEmail): Promise<boolean> {
  const db = await getDb();
  const result = await db.execute(`${INSERT} ON CONFLICT (case_id, file_name) DO NOTHING`, [...checked(input), 0]);
  return result.rowsAffected > 0;
}
