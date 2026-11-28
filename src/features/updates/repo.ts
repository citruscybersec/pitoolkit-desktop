import { getDb } from '../../lib/db';
import type { CalendarEvent } from '../../shared/feature';
import {
  compareUpdatesNewestFirst,
  hasProblems,
  UPDATE_METHODS,
  updateProblems,
  type ClientUpdate,
  type UpdateInput,
} from './logic';

const SELECT = `SELECT id, case_id AS caseId, sent_at AS sentAt, contact_id AS contactId, recipient,
  method, summary, next_update_due AS nextUpdateDue FROM client_updates`;

function normalise(input: UpdateInput): UpdateInput {
  if (!UPDATE_METHODS.includes(input.method)) throw new Error(`Unknown way of contacting the client "${input.method}".`);
  const problems = updateProblems(input);
  if (hasProblems(problems)) throw new Error(Object.values(problems)[0]);
  return {
    ...input,
    recipient: input.recipient.trim(),
    summary: input.summary.trim(),
    nextUpdateDue: input.nextUpdateDue === '' ? null : input.nextUpdateDue,
  };
}

/** A case's updates, newest first. */
export async function listUpdates(caseId: number): Promise<ClientUpdate[]> {
  const db = await getDb();
  const rows = await db.select<ClientUpdate>(`${SELECT} WHERE case_id = $1`, [caseId]);
  return rows.sort(compareUpdatesNewestFirst);
}

export async function createUpdate(caseId: number, input: UpdateInput): Promise<void> {
  const v = normalise(input);
  const db = await getDb();
  await db.execute(
    `INSERT INTO client_updates (case_id, sent_at, contact_id, recipient, method, summary, next_update_due)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [caseId, v.sentAt, v.contactId, v.recipient, v.method, v.summary, v.nextUpdateDue],
  );
}

export async function updateUpdate(id: number, input: UpdateInput): Promise<void> {
  const v = normalise(input);
  const db = await getDb();
  const result = await db.execute(
    `UPDATE client_updates SET sent_at = $1, contact_id = $2, recipient = $3, method = $4, summary = $5,
       next_update_due = $6 WHERE id = $7`,
    [v.sentAt, v.contactId, v.recipient, v.method, v.summary, v.nextUpdateDue, id],
  );
  if (result.rowsAffected === 0) throw new Error('This update no longer exists. It may have been deleted.');
}

export async function deleteUpdate(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM client_updates WHERE id = $1', [id]);
}

/**
 * For each open case, the next-update date of its most recent update (by
 * date sent, then by order entered), if that falls between `from` and `to`
 * inclusive. An older update's date is superseded by a newer update, even
 * when the newer one promises nothing. Closed cases are left out; a case on
 * hold keeps its update dates, as its deadlines are still real.
 */
export async function listUpdateDueEvents(from: string, to: string): Promise<CalendarEvent[]> {
  const db = await getDb();
  const rows = await db.select<{ id: number; caseId: number; date: string; title: string }>(
    `SELECT u.id, u.case_id AS caseId, u.next_update_due AS date, c.title
     FROM client_updates u JOIN cases c ON c.id = u.case_id
     WHERE c.status <> 'closed' AND u.next_update_due IS NOT NULL
       AND u.next_update_due >= $1 AND u.next_update_due <= $2
       AND NOT EXISTS (SELECT 1 FROM client_updates n WHERE n.case_id = u.case_id
         AND (n.sent_at > u.sent_at OR (n.sent_at = u.sent_at AND n.id > u.id)))
     ORDER BY u.next_update_due, u.id`,
    [from, to],
  );
  return rows.map((row) => ({
    id: `update-due-${row.id}`,
    date: row.date,
    title: 'Client update due',
    kind: 'update_due' as const,
    caseId: row.caseId,
    link: `/cases/${row.caseId}/updates`,
  }));
}
