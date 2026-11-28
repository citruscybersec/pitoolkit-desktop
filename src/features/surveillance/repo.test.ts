import { beforeEach, describe, expect, it } from 'vitest';

import { setDbForTests, type Db } from '../../lib/db';
import { createCase } from '../../shared/cases';
import { createTestDb } from '../../test/db';
import { buildLogText, endDateTime } from './logic';
import {
  SessionMoveIncompleteError, addEntry, countEntries, countLinkedEvidence, createSession, deleteEntry, deleteSession,
  finishSessionMove, getSession, listEntries, listSessions, setSessionEnd, updateEntry, updateSession,
  type SessionInput,
} from './repo';

let db: Db;
let caseId: number;

const input = (patch: Partial<SessionInput> = {}): SessionInput => ({
  caseId, sessionDate: '2026-11-27', startedAt: '2026-11-27T21:00', endedAt: null, subject: 'J. Brennan',
  location: '12 Oak St', investigator: 'A. Reyes', conditions: 'Clear', summary: '', ...patch,
});

beforeEach(async () => {
  db = await createTestDb();
  caseId = (await createCase({ title: 'Harlow v. Brennan', folderPath: 'Z:\\Cases\\Harlow' })).id;
});

describe('sessions', () => {
  it('saves and reads back every field exactly as given', async () => {
    const created = await createSession(input({ endedAt: '2026-11-28T00:40', summary: 'Quiet night.' }));
    expect(created).toEqual({ id: 1, ...input({ endedAt: '2026-11-28T00:40', summary: 'Quiet night.' }) });
    expect(await getSession(created.id)).toEqual(created);
  });

  it('lists a case’s sessions newest first with their entry counts, and only that case’s', async () => {
    const other = (await createCase({ title: 'Other', folderPath: 'Z:\\Cases\\Other' })).id;
    const older = await createSession(input({ sessionDate: '2026-11-20', startedAt: '2026-11-20T09:00' }));
    const evening = await createSession(input({ startedAt: '2026-11-27T21:00' }));
    const morning = await createSession(input({ startedAt: '2026-11-27T06:00' }));
    await createSession(input({ caseId: other }));
    await addEntry({ sessionId: evening.id, occurredAt: '2026-11-27T21:05', observation: 'a', location: '' });
    await addEntry({ sessionId: evening.id, occurredAt: '2026-11-27T21:06', observation: 'b', location: '' });

    const list = await listSessions(caseId);
    expect(list.map((s) => [s.id, s.entryCount])).toEqual([[evening.id, 2], [morning.id, 0], [older.id, 0]]);
  });

  it('returns null for a session that does not exist', async () => {
    expect(await getSession(99)).toBeNull();
  });

  it('updates and ends a session, and says when it has been deleted', async () => {
    const created = await createSession(input());
    const updated = await updateSession(created.id, { ...input(), subject: 'New subject', endedAt: '2026-11-28T01:00' });
    expect(updated).toMatchObject({ subject: 'New subject', endedAt: '2026-11-28T01:00' });
    await setSessionEnd(created.id, null);
    expect((await getSession(created.id))?.endedAt).toBeNull();
    await deleteSession(created.id);
    await expect(updateSession(created.id, input())).rejects.toThrow(/no longer exists/);
    await expect(setSessionEnd(created.id, '2026-11-28T01:00')).rejects.toThrow(/no longer exists/);
  });

  it('refuses a bad date, a bad time, over-long text and a missing case', async () => {
    await expect(createSession(input({ sessionDate: '2026-02-30' }))).rejects.toThrow(/date/);
    await expect(createSession(input({ startedAt: '2026-11-27 21:00' }))).rejects.toThrow(/start time/);
    await expect(createSession(input({ subject: 'x'.repeat(201) }))).rejects.toThrow(/too long/);
    await expect(createSession(input({ caseId: 999 }))).rejects.toThrow(/case no longer exists/);
    expect(await listSessions(caseId)).toEqual([]);
  });

  it('removes its entries when a session is deleted, and leaves other sessions alone', async () => {
    const doomed = await createSession(input());
    const kept = await createSession(input({ sessionDate: '2026-11-28' }));
    await addEntry({ sessionId: doomed.id, occurredAt: '2026-11-27T21:05', observation: 'a', location: '' });
    await addEntry({ sessionId: kept.id, occurredAt: '2026-11-28T21:05', observation: 'b', location: '' });
    await deleteSession(doomed.id);
    const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM surveillance_entries');
    expect(rows[0].n).toBe(1);
    expect(await listEntries(doomed.id)).toEqual([]);
    expect(await listEntries(kept.id)).toHaveLength(1);
  });
});

describe('entries', () => {
  it('lists in time order, keeping the order added within the same minute', async () => {
    const { id: sessionId } = await createSession(input());
    const add = (occurredAt: string, observation: string) => addEntry({ sessionId, occurredAt, observation, location: '' });
    await add('2026-11-27T21:10', 'first at 21:10');
    await add('2026-11-27T21:05', 'at 21:05');
    await add('2026-11-27T21:10', 'second at 21:10');
    await add('2026-11-28T00:02', 'after midnight');
    await add('2026-11-27T21:10', 'third at 21:10');
    expect((await listEntries(sessionId)).map((e) => e.observation)).toEqual([
      'at 21:05', 'first at 21:10', 'second at 21:10', 'third at 21:10', 'after midnight',
    ]);
  });

  it('stores the time exactly as typed and trims only surrounding spaces', async () => {
    const { id: sessionId } = await createSession(input());
    const added = await addEntry({ sessionId, occurredAt: '2026-11-27T21:07', observation: '  Van parks  ', location: ' Oak St ' });
    expect(added).toMatchObject({ occurredAt: '2026-11-27T21:07', observation: 'Van parks', location: 'Oak St' });
    expect(await listEntries(sessionId)).toEqual([added]);
  });

  it('refuses a blank observation, a bad time, over-long text and a deleted session', async () => {
    const { id: sessionId } = await createSession(input());
    await expect(addEntry({ sessionId, occurredAt: '2026-11-27T21:07', observation: '   ', location: '' })).rejects.toThrow(/Write what you observed/);
    await expect(addEntry({ sessionId, occurredAt: '21:07', observation: 'x', location: '' })).rejects.toThrow(/not valid/);
    await expect(addEntry({ sessionId, occurredAt: '2026-11-27T21:07', observation: 'x'.repeat(4001), location: '' })).rejects.toThrow(/too long/);
    await expect(addEntry({ sessionId: 999, occurredAt: '2026-11-27T21:07', observation: 'x', location: '' })).rejects.toThrow(/session no longer exists/);
    expect(await listEntries(sessionId)).toEqual([]);
  });

  it('edits an entry in place without changing its position among same-minute entries', async () => {
    const { id: sessionId } = await createSession(input());
    const a = await addEntry({ sessionId, occurredAt: '2026-11-27T21:10', observation: 'a', location: '' });
    await addEntry({ sessionId, occurredAt: '2026-11-27T21:10', observation: 'b', location: '' });
    await updateEntry(a.id, { occurredAt: '2026-11-27T21:10', observation: 'a edited', location: 'Gate' });
    expect((await listEntries(sessionId)).map((e) => [e.observation, e.location])).toEqual([['a edited', 'Gate'], ['b', '']]);
  });

  it('says so when an edited entry was deleted meanwhile, and deletes only the one entry', async () => {
    const { id: sessionId } = await createSession(input());
    const a = await addEntry({ sessionId, occurredAt: '2026-11-27T21:10', observation: 'a', location: '' });
    const b = await addEntry({ sessionId, occurredAt: '2026-11-27T21:11', observation: 'b', location: '' });
    await deleteEntry(a.id);
    await expect(updateEntry(a.id, { occurredAt: '2026-11-27T21:10', observation: 'x', location: '' })).rejects.toThrow(/no longer exists/);
    expect((await listEntries(sessionId)).map((e) => e.id)).toEqual([b.id]);
  });
});

describe('changing a session’s date', () => {
  const entry = (sessionId: number, occurredAt: string, observation: string) =>
    addEntry({ sessionId, occurredAt, observation, location: '' });
  const times = async (id: number) => (await listEntries(id)).map((e) => `${e.occurredAt} ${e.observation}`);

  // What the edit form sends: start and end worked out from the new date and the typed times.
  const moved = (date: string, start: string, end: string | null) => ({
    ...input(), sessionDate: date, startedAt: `${date}T${start}`, endedAt: end ? endDateTime(date, start, end) : null,
  });

  it('moves the start, the end and every entry by the same number of days (the review’s case)', async () => {
    const s = await createSession(input({ sessionDate: '2026-11-27', startedAt: '2026-11-27T09:00', endedAt: '2026-11-27T17:00' }));
    await entry(s.id, '2026-11-27T08:50', 'Arrived early');
    await entry(s.id, '2026-11-27T10:15', 'Subject left house');
    await entry(s.id, '2026-11-27T10:15', 'Subject drove off');
    const saved = await updateSession(s.id, moved('2026-11-24', '09:00', '17:00'));
    expect(saved).toMatchObject({ sessionDate: '2026-11-24', startedAt: '2026-11-24T09:00', endedAt: '2026-11-24T17:00' });
    expect(await times(s.id)).toEqual([
      '2026-11-24T08:50 Arrived early', '2026-11-24T10:15 Subject left house', '2026-11-24T10:15 Subject drove off',
    ]);
    const log = buildLogText('C', saved, await listEntries(s.id));
    expect(log).toContain('Date: Tuesday, November 24, 2026');
    expect(log).toContain('Ended: 17:00\n');
    expect(log).not.toContain('November 27');
  });

  it('keeps a session that crossed midnight crossing midnight, across a month end', async () => {
    const s = await createSession(input({ sessionDate: '2026-11-27', startedAt: '2026-11-27T22:00', endedAt: '2026-11-28T02:00' }));
    await entry(s.id, '2026-11-27T23:40', 'Lights off');
    await entry(s.id, '2026-11-28T00:20', 'Car arrives');
    const saved = await updateSession(s.id, moved('2026-11-30', '22:00', '02:00'));
    expect(saved).toMatchObject({ sessionDate: '2026-11-30', startedAt: '2026-11-30T22:00', endedAt: '2026-12-01T02:00' });
    expect(await times(s.id)).toEqual(['2026-11-30T23:40 Lights off', '2026-12-01T00:20 Car arrives']);
    const log = buildLogText('C', saved, await listEntries(s.id));
    expect(log).toContain('Ended: 02:00 on Tuesday, December 1, 2026');
    expect(log).toContain('\nTuesday, December 1, 2026\n00:20  Car arrives');
  });

  it('moves only that session’s entries, and changes nothing when repeated', async () => {
    const s = await createSession(input());
    const other = await createSession(input());
    await entry(s.id, '2026-11-27T21:30', 'a');
    await entry(other.id, '2026-11-27T21:30', 'b');
    await updateSession(s.id, moved('2026-11-25', '21:00', null));
    await updateSession(s.id, moved('2026-11-25', '21:00', null));
    expect(await times(s.id)).toEqual(['2026-11-25T21:30 a']);
    expect(await times(other.id)).toEqual(['2026-11-27T21:30 b']);
  });

  it('leaves entries alone when the date is not changed', async () => {
    const s = await createSession(input());
    await entry(s.id, '2026-11-27T21:30', 'a');
    await updateSession(s.id, { ...input(), subject: 'Changed' });
    expect(await times(s.id)).toEqual(['2026-11-27T21:30 a']);
  });

  it('if the session cannot be saved after the entries moved, says what was done and can finish it', async () => {
    const s = await createSession(input({ endedAt: '2026-11-28T01:00' }));
    await entry(s.id, '2026-11-27T21:30', 'a');
    await entry(s.id, '2026-11-28T00:30', 'b');
    let failSessionUpdate = true;
    setDbForTests({
      select: (sql, params) => db.select(sql, params),
      execute: async (sql, params) => {
        if (failSessionUpdate && sql.trimStart().startsWith('UPDATE surveillance_sessions')) throw new Error('The disk is busy.');
        return db.execute(sql, params);
      },
    });
    const error = await updateSession(s.id, moved('2026-11-24', '21:00', '01:00')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SessionMoveIncompleteError);
    expect((error as Error).message).toBe(
      'The 2 entries were moved to Tuesday, November 24, 2026, but the session itself could not be saved, so it still shows ' +
        'Friday, November 27, 2026 (The disk is busy.). Until this is finished the log is wrong, so do not copy it. ' +
        'Press Finish the move to save the session. Do not change the date again before then, or the entries would be moved a second time.',
    );
    expect(await times(s.id)).toEqual(['2026-11-24T21:30 a', '2026-11-25T00:30 b']);
    expect((await getSession(s.id))?.sessionDate).toBe('2026-11-27');

    failSessionUpdate = false;
    const finished = await finishSessionMove(error as SessionMoveIncompleteError);
    expect(finished).toMatchObject({ sessionDate: '2026-11-24', startedAt: '2026-11-24T21:00', endedAt: '2026-11-25T01:00' });
    // Finishing twice is harmless, and the entries were moved only once.
    expect(await finishSessionMove(error as SessionMoveIncompleteError)).toEqual(finished);
    expect(await times(s.id)).toEqual(['2026-11-24T21:30 a', '2026-11-25T00:30 b']);
  });

  it('changes nothing if the entries cannot be moved', async () => {
    const s = await createSession(input());
    await entry(s.id, '2026-11-27T21:30', 'a');
    setDbForTests({
      select: (sql, params) => db.select(sql, params),
      execute: async (sql, params) => {
        if (sql.trimStart().startsWith('UPDATE surveillance_entries')) throw new Error('The disk is busy.');
        return db.execute(sql, params);
      },
    });
    await expect(updateSession(s.id, moved('2026-11-24', '21:00', null))).rejects.toThrow(/nothing was changed/);
    expect(await times(s.id)).toEqual(['2026-11-27T21:30 a']);
    expect((await getSession(s.id))?.sessionDate).toBe('2026-11-27');
  });
});

describe('counts for the session screen', () => {
  it('counts a session’s entries and the evidence linked to it, and deleting the session keeps the evidence', async () => {
    const s = await createSession(input());
    const other = await createSession(input());
    await addEntry({ sessionId: s.id, occurredAt: '2026-11-27T21:30', observation: 'a', location: '' });
    for (const session of [s.id, s.id, other.id]) {
      await db.execute("INSERT INTO evidence (case_id, title, surveillance_session_id) VALUES ($1, 'Photo', $2)", [caseId, session]);
    }
    expect(await countEntries(s.id)).toBe(1);
    expect(await countLinkedEvidence(s.id)).toBe(2);
    expect(await countLinkedEvidence(other.id)).toBe(1);
    await deleteSession(s.id);
    const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM evidence');
    expect(rows[0].n).toBe(3);
    expect(await countLinkedEvidence(s.id)).toBe(0);
  });
});
