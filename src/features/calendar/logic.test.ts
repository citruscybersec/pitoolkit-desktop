import { describe, expect, it } from 'vitest';

import { canBeDone, eventProblems, normaliseTime, type OwnEventInput } from './logic';

const ok: OwnEventInput = {
  caseId: null,
  title: 'Hearing',
  kind: 'court_date',
  eventDate: '2026-11-27',
  startTime: '09:00',
  endTime: '10:00',
  location: 'Dept 12',
  notes: '',
};

describe('eventProblems', () => {
  it('accepts a complete event, an all-day event and equal start and end', () => {
    expect(eventProblems(ok)).toEqual({});
    expect(eventProblems({ ...ok, startTime: null, endTime: null })).toEqual({});
    expect(eventProblems({ ...ok, endTime: '09:00' })).toEqual({});
  });

  it('flags an end time before the start time', () => {
    expect(eventProblems({ ...ok, startTime: '10:00', endTime: '09:00' }).endTime).toMatch(/before the start/);
  });

  it('needs a start time when there is an end time', () => {
    expect(eventProblems({ ...ok, startTime: null, endTime: '09:00' }).endTime).toMatch(/start time/);
  });

  it('rejects a missing title, an unreal date and unreadable times', () => {
    expect(eventProblems({ ...ok, title: '  ' }).title).toBeDefined();
    expect(eventProblems({ ...ok, eventDate: '2026-02-30' }).eventDate).toBeDefined();
    expect(eventProblems({ ...ok, startTime: '25:00' }).startTime).toBeDefined();
    expect(eventProblems({ ...ok, endTime: 'noon' }).endTime).toBeDefined();
  });

  it('rejects over-long text', () => {
    expect(eventProblems({ ...ok, title: 'x'.repeat(201) }).title).toBeDefined();
    expect(eventProblems({ ...ok, notes: 'x'.repeat(5001) }).notes).toBeDefined();
  });
});

describe('small helpers', () => {
  it('pads single-digit hours', () => {
    expect(normaliseTime('9:30')).toBe('09:30');
    expect(normaliseTime(' 14:05 ')).toBe('14:05');
    expect(normaliseTime('later')).toBe('later');
  });

  it('allows done only on reminders and deadlines', () => {
    expect(canBeDone('reminder')).toBe(true);
    expect(canBeDone('deadline')).toBe(true);
    expect(canBeDone('court_date')).toBe(false);
    expect(canBeDone('event')).toBe(false);
  });
});
