import { beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../lib/db';
import { createTestDb } from '../../test/db';
import type { UpdateInput } from './logic';
import { createUpdate, deleteUpdate, listUpdateDueEvents, listUpdates, updateUpdate } from './repo';

let db: Db;

async function addCase(title: string, status = 'open'): Promise<number> {
  const result = await db.execute('INSERT INTO cases (title, folder_path, status) VALUES ($1, $2, $3)', [title, `Z:\\${title}`, status]);
  return result.lastInsertId;
}

const input = (sentAt: string, nextUpdateDue: string | null, extra: Partial<UpdateInput> = {}): UpdateInput => ({
  sentAt,
  contactId: null,
  recipient: 'Dana Whitfield',
  method: 'email',
  summary: 'Sent the report.',
  nextUpdateDue,
  ...extra,
});

beforeEach(async () => {
  db = await createTestDb();
});

describe('updates', () => {
  it('lists a case\'s updates newest first and keeps other cases apart', async () => {
    const a = await addCase('A');
    const b = await addCase('B');
    await createUpdate(a, input('2026-03-01T09:00', null, { summary: 'older' }));
    await createUpdate(a, input('2026-03-05T09:00', null, { summary: 'newer' }));
    await createUpdate(b, input('2026-03-09T09:00', null, { summary: 'other case' }));
    expect((await listUpdates(a)).map((u) => u.summary)).toEqual(['newer', 'older']);
  });

  it('trims text, stores an empty next date as none, and rejects invalid input', async () => {
    const a = await addCase('A');
    await createUpdate(a, input('2026-03-01T09:00', null, { summary: '  hello  ', recipient: '  Sam ' }));
    const [saved] = await listUpdates(a);
    expect(saved).toMatchObject({ summary: 'hello', recipient: 'Sam', nextUpdateDue: null, method: 'email' });
    await expect(createUpdate(a, input('2026-03-01T09:00', null, { summary: ' ' }))).rejects.toThrow(/summary/);
    await expect(createUpdate(a, input('2026-03-01T09:00', null, { method: 'pigeon' as never }))).rejects.toThrow(/pigeon/);
  });

  it('edits and deletes, and says so when the update is already gone', async () => {
    const a = await addCase('A');
    await createUpdate(a, input('2026-03-01T09:00', null));
    const [saved] = await listUpdates(a);
    await updateUpdate(saved.id, input('2026-03-01T09:00', '2026-04-01', { summary: 'changed' }));
    expect((await listUpdates(a))[0]).toMatchObject({ summary: 'changed', nextUpdateDue: '2026-04-01' });
    await deleteUpdate(saved.id);
    expect(await listUpdates(a)).toEqual([]);
    await expect(updateUpdate(saved.id, input('2026-03-01T09:00', null))).rejects.toThrow(/no longer exists/);
  });
});

describe('listUpdateDueEvents', () => {
  it('gives only the most recent update\'s due date for a case', async () => {
    const a = await addCase('Harlow');
    await createUpdate(a, input('2026-03-01T09:00', '2026-03-10'));
    await createUpdate(a, input('2026-03-05T09:00', '2026-03-20'));
    const events = await listUpdateDueEvents('2026-03-01', '2026-03-31');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      date: '2026-03-20',
      kind: 'update_due',
      caseId: a,
      link: `/cases/${a}/updates`,
      title: 'Client update due',
    });
    expect(events[0].id).toMatch(/^update-due-\d+$/);
  });

  it('drops the older date when a newer update promises nothing', async () => {
    const a = await addCase('A');
    await createUpdate(a, input('2026-03-01T09:00', '2026-03-10'));
    await createUpdate(a, input('2026-03-05T09:00', null));
    expect(await listUpdateDueEvents('2026-01-01', '2026-12-31')).toEqual([]);
  });

  it('leaves out closed cases, including one closed after an update was promised, but keeps on-hold cases', async () => {
    const open = await addCase('Open');
    const closing = await addCase('Closing');
    const hold = await addCase('Hold', 'on_hold');
    for (const id of [open, closing, hold]) await createUpdate(id, input('2026-03-01T09:00', '2026-03-10'));
    expect(await listUpdateDueEvents('2026-03-01', '2026-03-31')).toHaveLength(3);
    await db.execute("UPDATE cases SET status = 'closed' WHERE id = $1", [closing]);
    const events = await listUpdateDueEvents('2026-03-01', '2026-03-31');
    expect(events.map((e) => e.caseId)).toEqual([open, hold]);
  });

  it('includes both ends of the range and nothing outside it', async () => {
    const a = await addCase('A');
    const b = await addCase('B');
    const c = await addCase('C');
    await createUpdate(a, input('2026-02-01T09:00', '2026-03-01'));
    await createUpdate(b, input('2026-02-01T09:00', '2026-03-31'));
    await createUpdate(c, input('2026-02-01T09:00', '2026-04-01'));
    const events = await listUpdateDueEvents('2026-03-01', '2026-03-31');
    expect(events.map((e) => e.date)).toEqual(['2026-03-01', '2026-03-31']);
  });
});
