import { describe, expect, it } from 'vitest';

import {
  allowedActions,
  attemptProblems,
  carryOverFromAttempt,
  describeDate,
  describeDateTime,
  isLocalDateTime,
  jobProblems,
  notServedProblem,
  serviceRecordProblems,
  serviceRecordWarnings,
  type JobInput,
  type ServiceRecordInput,
} from './rules';

const job: JobInput = {
  recipientName: 'Ray Castillo',
  recipientContactId: null,
  documents: 'Deposition subpoena',
  serviceAddress: '18 Elm St',
  deadline: '2026-12-10',
  courtDate: null,
  instructions: '',
  feeCents: 7500,
};

const record: ServiceRecordInput = {
  servedAt: '2026-12-01T18:40',
  servedTo: 'Ray Castillo',
  servedRelationship: '',
  servedMethod: 'personal',
  servedAddress: '18 Elm St',
  servedDescription: 'Male, about 50, grey beard',
};

describe('jobProblems', () => {
  it('accepts a complete job and a job with only a recipient', () => {
    expect(jobProblems(job)).toEqual({});
    expect(jobProblems({ ...job, documents: '', serviceAddress: '', deadline: null, feeCents: 0 })).toEqual({});
  });

  it('needs a recipient name that is not just spaces', () => {
    expect(jobProblems({ ...job, recipientName: '   ' }).recipientName).toMatch(/Enter the name/);
  });

  it('refuses over-long text instead of cutting it short', () => {
    expect(jobProblems({ ...job, serviceAddress: 'x'.repeat(1001) }).serviceAddress).toMatch(/too long \(1,001 characters\)/);
    expect(jobProblems({ ...job, recipientName: 'x'.repeat(201) }).recipientName).toMatch(/too long/);
  });

  it('refuses a serve-by date that is not a real date and a negative or fractional fee', () => {
    expect(jobProblems({ ...job, deadline: '2026-02-30' }).deadline).toBeDefined();
    expect(jobProblems({ ...job, feeCents: -1 }).feeCents).toBeDefined();
    expect(jobProblems({ ...job, feeCents: 12.5 }).feeCents).toBeDefined();
  });
});

describe('attemptProblems', () => {
  it('needs a full, real date and time', () => {
    const attempt = { attemptedAt: '2026-12-01T09:15', address: '', outcome: 'no_answer' as const, notes: '' };
    expect(attemptProblems(attempt)).toEqual({});
    expect(attemptProblems({ ...attempt, attemptedAt: '' }).attemptedAt).toMatch(/Enter the date and time/);
    expect(attemptProblems({ ...attempt, attemptedAt: '2026-12-01' }).attemptedAt).toMatch(/including the time/);
    expect(attemptProblems({ ...attempt, attemptedAt: '2026-12-01T24:00' }).attemptedAt).toBeDefined();
  });
});

describe('serviceRecordProblems', () => {
  it('accepts a complete record', () => {
    expect(serviceRecordProblems(record, '2026-11-28T10:00')).toEqual({});
  });

  it('needs a time of service and a method', () => {
    const problems = serviceRecordProblems({ ...record, servedAt: '', servedMethod: '' }, null);
    expect(problems.servedAt).toBe('Enter the date and time the papers were served.');
    expect(problems.servedMethod).toBe('Choose how the papers were served.');
  });

  it('refuses a time of service earlier than the first attempt, and allows the same minute', () => {
    expect(serviceRecordProblems(record, '2026-12-01T18:41').servedAt).toMatch(
      /earlier than the first attempt \(Tuesday, December 1, 2026 at 6:41 PM\)/,
    );
    expect(serviceRecordProblems(record, '2026-12-01T18:40')).toEqual({});
  });

  it('allows any time when there are no attempts', () => {
    expect(serviceRecordProblems(record, null)).toEqual({});
  });
});

describe('serviceRecordWarnings', () => {
  it('warns, without blocking, when service is after the serve-by date', () => {
    expect(serviceRecordWarnings('2026-12-11T08:00', '2026-12-10', '2026-12-12T00:00')).toEqual([
      'This is after the serve-by date (Thursday, December 10, 2026). You can still save it.',
    ]);
    expect(serviceRecordWarnings('2026-12-10T23:59', '2026-12-10', '2026-12-12T00:00')).toEqual([]);
  });

  it('warns about a time in the future', () => {
    expect(serviceRecordWarnings('2026-12-12T00:01', null, '2026-12-12T00:00')).toEqual([
      'This time is in the future. Check the date and time before saving.',
    ]);
  });
});

describe('carryOverFromAttempt', () => {
  it('copies the attempt’s time and address exactly and keeps everything else', () => {
    const empty: ServiceRecordInput = { ...record, servedAt: '', servedAddress: '', servedTo: 'Kept' };
    expect(carryOverFromAttempt({ attemptedAt: '2026-12-03T07:05', address: '  Apt 4,\n18 Elm St ' }, empty)).toEqual({
      ...empty,
      servedAt: '2026-12-03T07:05',
      servedAddress: '  Apt 4,\n18 Elm St ',
    });
  });
});

describe('allowedActions', () => {
  it('offers recording, not served and cancel only while open, and reopen otherwise', () => {
    expect(allowedActions('open')).toEqual({ recordService: true, editService: false, markNotServed: true, cancel: true, reopen: false });
    expect(allowedActions('served')).toEqual({ recordService: false, editService: true, markNotServed: false, cancel: false, reopen: true });
    expect(allowedActions('cancelled').reopen).toBe(true);
    expect(allowedActions('not_served').recordService).toBe(false);
  });
});

describe('notServedProblem', () => {
  it('needs notes on the diligence shown', () => {
    expect(notServedProblem(' ')).toMatch(/Describe the efforts/);
    expect(notServedProblem('Five attempts at two addresses.')).toBeNull();
  });
});

describe('describing dates', () => {
  it('writes dates and times out in full, the same on every computer', () => {
    expect(describeDate('2026-11-27')).toBe('Friday, November 27, 2026');
    expect(describeDateTime('2026-11-27T00:05')).toBe('Friday, November 27, 2026 at 12:05 AM');
    expect(describeDateTime('2026-11-27T12:00')).toBe('Friday, November 27, 2026 at 12:00 PM');
    expect(describeDateTime('2026-11-27T23:59')).toBe('Friday, November 27, 2026 at 11:59 PM');
  });

  it('returns an unreadable value exactly as stored', () => {
    expect(describeDateTime('sometime Tuesday')).toBe('sometime Tuesday');
    expect(isLocalDateTime('2026-11-27T14:05:00')).toBe(false);
  });
});
