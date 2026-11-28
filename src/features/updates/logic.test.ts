import { describe, expect, it } from 'vitest';

import { latestUpdate, nextUpdateDue, updateProblems, type ClientUpdate, type UpdateInput } from './logic';

const update = (id: number, sentAt: string, nextUpdateDue: string | null): ClientUpdate => ({
  id,
  caseId: 1,
  sentAt,
  contactId: null,
  recipient: '',
  method: 'email',
  summary: 's',
  nextUpdateDue,
});

describe('latest update and next due date', () => {
  it('uses the most recent update by date sent, whatever order they were entered', () => {
    const list = [update(1, '2026-03-01T09:00', '2026-03-10'), update(2, '2026-02-01T09:00', '2026-04-01')];
    expect(latestUpdate(list)?.id).toBe(1);
    expect(nextUpdateDue(list)).toBe('2026-03-10');
  });

  it('breaks a tie on sent time by the order entered', () => {
    const list = [update(5, '2026-03-01T09:00', '2026-03-10'), update(6, '2026-03-01T09:00', '2026-03-20')];
    expect(nextUpdateDue(list)).toBe('2026-03-20');
  });

  it('lets a newer update with no promise supersede an older promise', () => {
    expect(nextUpdateDue([update(1, '2026-03-01T09:00', '2026-03-10'), update(2, '2026-03-05T09:00', null)])).toBeNull();
  });

  it('has nothing for an empty log', () => {
    expect(latestUpdate([])).toBeNull();
    expect(nextUpdateDue([])).toBeNull();
  });
});

describe('updateProblems', () => {
  const ok: UpdateInput = {
    sentAt: '2026-03-01T09:00',
    contactId: null,
    recipient: 'Dana',
    method: 'phone',
    summary: 'Told her about the filing.',
    nextUpdateDue: '2026-03-08',
  };

  it('accepts a complete update', () => {
    expect(updateProblems(ok)).toEqual({});
  });

  it('asks for a summary, ignoring blanks', () => {
    expect(updateProblems({ ...ok, summary: '   ' }).summary).toMatch(/summary/);
  });

  it('rejects an over-long summary and recipient', () => {
    expect(updateProblems({ ...ok, summary: 'x'.repeat(5001) }).summary).toBeDefined();
    expect(updateProblems({ ...ok, recipient: 'x'.repeat(201) }).recipient).toBeDefined();
  });

  it('rejects an unreal send time and an unreal or earlier next date', () => {
    expect(updateProblems({ ...ok, sentAt: '2026-02-30T09:00' }).sentAt).toBeDefined();
    expect(updateProblems({ ...ok, sentAt: '' }).sentAt).toBeDefined();
    expect(updateProblems({ ...ok, nextUpdateDue: '2026-13-01' }).nextUpdateDue).toBeDefined();
    expect(updateProblems({ ...ok, nextUpdateDue: '2026-02-28' }).nextUpdateDue).toMatch(/before/);
  });

  it('allows the next update on the day sent, or none', () => {
    expect(updateProblems({ ...ok, nextUpdateDue: '2026-03-01' })).toEqual({});
    expect(updateProblems({ ...ok, nextUpdateDue: null })).toEqual({});
  });

  it('refuses an update dated after today, when told what today is', () => {
    const sent = ok.sentAt.slice(0, 10);
    const dayBefore = new Date(`${sent}T12:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    expect(updateProblems(ok, sent)).toEqual({});
    expect(updateProblems(ok, '2099-01-01')).toEqual({});
    expect(updateProblems(ok, dayBefore.toISOString().slice(0, 10)).sentAt).toMatch(/after today/);
    // Without today (the data layer), the date is only checked for being real.
    expect(updateProblems({ ...ok, sentAt: '2099-01-01T09:00', nextUpdateDue: null })).toEqual({});
  });
});
