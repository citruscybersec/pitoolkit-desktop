import { describe, expect, it } from 'vitest';

import {
  addDays, buildLogText, clockText, daysBetween, suggestedEntryTime, timeEntryFromSession, endDateTime, entryDateTime, isValidDateTime, longDate, minutesBetween, noLengthReason,
  outOfRange, parseTime, sessionMinutes, shiftDateTime, sortEntries, totalSessionMinutes,
} from './logic';
import type { SessionEntry, SurveillanceSession } from './repo';

const session = (patch: Partial<SurveillanceSession> = {}): SurveillanceSession => ({
  id: 1, caseId: 1, sessionDate: '2026-11-27', startedAt: '2026-11-27T21:00', endedAt: null,
  subject: '', location: '', investigator: '', conditions: '', summary: '', ...patch,
});
const entry = (id: number, occurredAt: string, observation = 'x', location = ''): SessionEntry => ({
  id, sessionId: 1, occurredAt, observation, location,
});

describe('parseTime', () => {
  it('reads the ways a person types a time', () => {
    expect(parseTime('21:30')).toBe('21:30');
    expect(parseTime('9:05')).toBe('09:05');
    expect(parseTime('2130')).toBe('21:30');
    expect(parseTime('905')).toBe('09:05');
    expect(parseTime(' 00:00 ')).toBe('00:00');
  });
  it('refuses anything that is not a time', () => {
    for (const bad of ['', '9', '24:00', '12:60', '2460', 'abc', '12:5', '1:2:3']) expect(parseTime(bad)).toBeNull();
  });
});

describe('isValidDateTime', () => {
  it('checks the shape and the calendar', () => {
    expect(isValidDateTime('2026-11-27T21:05')).toBe(true);
    expect(isValidDateTime('2026-02-30T10:00')).toBe(false);
    expect(isValidDateTime('2026-11-27T24:00')).toBe(false);
    expect(isValidDateTime('2026-11-27 21:05')).toBe(false);
  });
});

describe('entryDateTime (which date a typed time belongs to)', () => {
  // An overnight session on Friday 27 November, started 22:00.
  const night = { sessionDate: '2026-11-27', startedAt: '2026-11-27T22:00' as string | null, endedAt: null as string | null };
  const at = (input: Parameters<typeof entryDateTime>[0]) => entryDateTime(input).occurredAt;

  it('uses the session date for a time at or after the start', () => {
    expect(entryDateTime({ ...night, time: '22:00', now: '2026-11-27T22:00' })).toEqual({ occurredAt: '2026-11-27T22:00', nextDay: false, ambiguous: false });
    expect(at({ ...night, time: '23:59', now: '2026-11-28T01:00' })).toBe('2026-11-27T23:59');
  });

  it('live overnight: after midnight, a time before the start that has already happened today goes on the next day', () => {
    expect(entryDateTime({ ...night, time: '00:30', now: '2026-11-28T00:31' })).toEqual({ occurredAt: '2026-11-28T00:30', nextDay: true, ambiguous: true });
    expect(at({ ...night, time: '01:15', now: '2026-11-28T01:15' })).toBe('2026-11-28T01:15');
  });

  it('live overnight: a time a little before the start that is still to come today stays on the session date', () => {
    // 21:55 today has not happened yet at 01:30, so it can only be just before Friday's 22:00 start.
    expect(entryDateTime({ ...night, time: '21:55', now: '2026-11-28T01:30' })).toEqual({ occurredAt: '2026-11-27T21:55', nextDay: false, ambiguous: true });
  });

  it('on the session date itself, an early time is before the start, never the next day', () => {
    expect(at({ ...night, time: '21:45', now: '2026-11-27T21:50' })).toBe('2026-11-27T21:45');
    expect(at({ ...night, time: '00:30', now: '2026-11-27T23:00' })).toBe('2026-11-27T00:30');
  });

  it('filled in days later with no other evidence: today alone never moves an entry to the next day', () => {
    // The review's case: a 09:00 to 17:00 session on the 24th typed up on the 26th.
    const day = { sessionDate: '2026-11-24', startedAt: '2026-11-24T09:00', endedAt: '2026-11-24T17:00' };
    expect(entryDateTime({ ...day, time: '08:50', now: '2026-11-26T10:00' })).toEqual({ occurredAt: '2026-11-24T08:50', nextDay: false, ambiguous: true });
    expect(outOfRange('2026-11-24T08:50', day)).toBe('before');
    // The same with a session still open, and with an overnight one.
    expect(at({ ...day, endedAt: null, time: '08:50', now: '2026-11-26T10:00' })).toBe('2026-11-24T08:50');
    expect(at({ ...night, time: '21:55', now: '2026-11-30T10:00' })).toBe('2026-11-27T21:55');
    expect(at({ ...night, time: '00:30', now: '2026-11-30T10:00' })).toBe('2026-11-27T00:30');
  });

  it('an end on the next day is evidence, for times up to the end', () => {
    const ended = { ...night, endedAt: '2026-11-28T02:00' };
    expect(at({ ...ended, time: '01:30', now: '2026-11-30T10:00' })).toBe('2026-11-28T01:30');
    expect(at({ ...ended, time: '02:00', now: '2026-11-30T10:00' })).toBe('2026-11-28T02:00');
    // 21:55 is long after a 02:00 end, so it is just before the 22:00 start.
    expect(at({ ...ended, time: '21:55', now: '2026-11-30T10:00' })).toBe('2026-11-27T21:55');
  });

  it('an end on the session date is evidence the session did not cross midnight', () => {
    expect(at({ ...night, endedAt: '2026-11-27T23:30', time: '00:30', now: '2026-11-30T10:00', hasNextDayEntry: true })).toBe('2026-11-27T00:30');
  });

  it('an entry already dated the next day is evidence while the session is open', () => {
    expect(at({ ...night, time: '01:00', now: '2026-11-30T10:00', hasNextDayEntry: true })).toBe('2026-11-28T01:00');
  });

  it('never dates an entry later than now', () => {
    expect(at({ ...night, time: '03:00', now: '2026-11-28T01:00', hasNextDayEntry: true })).toBe('2026-11-27T03:00');
  });

  it('never moves an entry when the session has no start time', () => {
    expect(entryDateTime({ ...night, startedAt: null, time: '00:10', now: '2026-11-28T00:15' })).toEqual({ occurredAt: '2026-11-27T00:10', nextDay: false, ambiguous: false });
  });

  it('rolls over month and year ends', () => {
    expect(at({ sessionDate: '2026-12-31', startedAt: '2026-12-31T22:00', endedAt: null, time: '00:05', now: '2027-01-01T00:06' })).toBe('2027-01-01T00:05');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });
});

describe('moving dates by whole days', () => {
  it('counts the days between two dates, across months, years and clock changes', () => {
    expect(daysBetween('2026-11-27', '2026-11-24')).toBe(-3);
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(daysBetween('2026-11-27', '2026-11-27')).toBe(0);
  });
  it('keeps the time of day', () => {
    expect(shiftDateTime('2026-11-28T00:20', -3)).toBe('2026-11-25T00:20');
    expect(shiftDateTime('2026-12-31T23:59', 1)).toBe('2027-01-01T23:59');
  });
});

describe('sortEntries', () => {
  it('orders by time and keeps the order added within one minute', () => {
    const sorted = sortEntries([
      entry(5, '2026-11-27T21:10'), entry(3, '2026-11-27T21:10'), entry(4, '2026-11-27T21:05'),
      entry(9, '2026-11-28T00:01'), entry(1, '2026-11-27T21:10'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([4, 1, 3, 5, 9]);
  });
});

describe('outOfRange', () => {
  const ended = session({ endedAt: '2026-11-28T01:00' });
  it('marks entries before the start and after the end', () => {
    expect(outOfRange('2026-11-27T20:59', ended)).toBe('before');
    expect(outOfRange('2026-11-28T01:01', ended)).toBe('after');
  });
  it('does not mark the start, the end, or anything between, even across midnight', () => {
    expect(outOfRange('2026-11-27T21:00', ended)).toBeNull();
    expect(outOfRange('2026-11-28T01:00', ended)).toBeNull();
    expect(outOfRange('2026-11-28T00:15', ended)).toBeNull();
  });
  it('has no upper limit while the session is running, and no lower limit without a start', () => {
    expect(outOfRange('2026-11-30T09:00', session())).toBeNull();
    expect(outOfRange('2026-11-01T09:00', session({ startedAt: null }))).toBeNull();
  });
});

describe('endDateTime', () => {
  it('puts an end time earlier than the start on the next day', () => {
    expect(endDateTime('2026-11-27', '21:00', '02:15')).toBe('2026-11-28T02:15');
    expect(endDateTime('2026-11-27', '21:00', '23:00')).toBe('2026-11-27T23:00');
  });
  it('always works the end out from the session date, never from an old end', () => {
    // The review's case: the date was corrected from the 27th to the 24th.
    expect(endDateTime('2026-11-24', '09:00', '17:00')).toBe('2026-11-24T17:00');
    expect(endDateTime('2026-11-24', '22:00', '02:00')).toBe('2026-11-25T02:00');
  });
  it('keeps an end with no start on the session date', () => {
    expect(endDateTime('2026-11-24', null, '02:00')).toBe('2026-11-24T02:00');
  });
});

describe('longDate', () => {
  it('writes the date out in English', () => {
    expect(longDate('2026-11-27')).toBe('Friday, November 27, 2026');
  });
});

describe('buildLogText', () => {
  it('writes the header, one line per entry in time order, then the summary', () => {
    const text = buildLogText(
      'Harlow v. Brennan',
      session({
        endedAt: '2026-11-28T00:40', subject: 'J. Brennan', location: '12 Oak St', investigator: 'A. Reyes',
        conditions: 'Clear, dark, grey van', summary: 'Subject left at 21:35 and returned at 00:20.',
      }),
      [
        entry(3, '2026-11-28T00:20', 'Subject returns home'),
        entry(2, '2026-11-27T21:35', 'Subject leaves in sedan', 'Oak St'),
        entry(1, '2026-11-27T21:35', 'Subject exits front door'),
      ],
    );
    expect(text).toBe(
      [
        'SURVEILLANCE LOG',
        'Case: Harlow v. Brennan',
        'Date: Friday, November 27, 2026',
        'Subject: J. Brennan',
        'Location: 12 Oak St',
        'Investigator: A. Reyes',
        'Conditions: Clear, dark, grey van',
        'Started: 21:00',
        'Ended: 00:40 on Saturday, November 28, 2026',
        '',
        'LOG',
        '21:35  Subject exits front door',
        '21:35  Subject leaves in sedan (Oak St)',
        '',
        'Saturday, November 28, 2026',
        '00:20  Subject returns home',
        '',
        'SUMMARY',
        'Subject left at 21:35 and returned at 00:20.',
      ].join('\n'),
    );
  });

  it('says so when there are no entries, and leaves out empty details', () => {
    const text = buildLogText('Empty case', session({ startedAt: null }), []);
    expect(text).toBe(['SURVEILLANCE LOG', 'Case: Empty case', 'Date: Friday, November 27, 2026', '', 'LOG', 'No entries were recorded.'].join('\n'));
  });
});

describe('session length', () => {
  it('is the minutes from start to end, including a session that ran past midnight', () => {
    expect(sessionMinutes(session({ startedAt: '2026-11-27T06:30', endedAt: '2026-11-27T10:15' }))).toBe(225);
    // The end is stored on the next day, as the session form works it out.
    const end = endDateTime('2026-11-27', '21:00', '01:30');
    expect(end).toBe('2026-11-28T01:30');
    expect(sessionMinutes(session({ startedAt: '2026-11-27T21:00', endedAt: end }))).toBe(270);
    // Across a month end and a year end.
    expect(minutesBetween('2026-12-31T23:50', '2027-01-01T00:20')).toBe(30);
    expect(minutesBetween('2026-02-28T22:00', '2026-03-01T02:00')).toBe(240);
  });

  it('has no length, rather than zero, without a start or an end, or with an end not after the start', () => {
    expect(sessionMinutes(session({ endedAt: null }))).toBeNull();
    expect(noLengthReason(session({ endedAt: null }))).toBe('No length: no end time yet');
    expect(sessionMinutes(session({ startedAt: null, endedAt: '2026-11-27T22:00' }))).toBeNull();
    expect(noLengthReason(session({ startedAt: null, endedAt: '2026-11-27T22:00' }))).toBe('No length: no start time');
    expect(noLengthReason(session({ startedAt: null, endedAt: null }))).toBe('No length: no start or end time');
    expect(sessionMinutes(session({ endedAt: '2026-11-27T21:00' }))).toBeNull();
    expect(sessionMinutes(session({ endedAt: '2026-11-27T20:00' }))).toBeNull();
    expect(noLengthReason(session({ endedAt: '2026-11-27T20:00' }))).toBe('No length: the end is not after the start');
    expect(sessionMinutes(session({ endedAt: 'not a time' }))).toBeNull();
    expect(noLengthReason(session({ endedAt: '2026-11-27T23:00' }))).toBeNull();
  });

  it('adds up the sessions that have a length and counts the others separately', () => {
    expect(totalSessionMinutes([])).toEqual({ minutes: 0, counted: 0, uncounted: 0 });
    expect(
      totalSessionMinutes([
        session({ startedAt: '2026-11-20T06:30', endedAt: '2026-11-20T14:00' }),
        session({ startedAt: '2026-11-24T21:00', endedAt: '2026-11-25T01:30' }),
        session({ endedAt: null }),
      ]),
    ).toEqual({ minutes: 450 + 270, counted: 2, uncounted: 1 });
  });
});

describe('a time entry from a session', () => {
  it('starts with the session date, its length and its times on a 12-hour clock', () => {
    expect(timeEntryFromSession(session({ sessionDate: '2026-11-20', startedAt: '2026-11-20T06:30', endedAt: '2026-11-20T10:15' }))).toEqual({
      workDate: '2026-11-20',
      minutes: 225,
      description: 'Surveillance, 6:30 AM to 10:15 AM',
    });
    // Past midnight: dated by the session, the length counted across midnight.
    expect(timeEntryFromSession(session({ sessionDate: '2026-11-24', startedAt: '2026-11-24T21:00', endedAt: '2026-11-25T00:30' }))).toEqual({
      workDate: '2026-11-24',
      minutes: 210,
      description: 'Surveillance, 9:00 PM to 12:30 AM',
    });
  });

  it('is not offered for a session with no length', () => {
    expect(timeEntryFromSession(session({ endedAt: null }))).toBeNull();
    expect(timeEntryFromSession(session({ startedAt: null, endedAt: '2026-11-27T23:00' }))).toBeNull();
  });

  it('writes times as a person reads them', () => {
    expect(clockText('00:05')).toBe('12:05 AM');
    expect(clockText('12:00')).toBe('12:00 PM');
    expect(clockText('23:59')).toBe('11:59 PM');
    expect(clockText('bad')).toBe('bad');
  });
});

describe('the time a new log entry starts with', () => {
  const past = session({ sessionDate: '2026-11-20', startedAt: '2026-11-20T06:30', endedAt: '2026-11-20T14:00' });
  const now = '2026-11-27T15:42';

  it('follows the clock for a session happening today, or running past midnight from yesterday', () => {
    expect(suggestedEntryTime(session({ sessionDate: '2026-11-27' }), [entry(1, '2026-11-27T21:10')], now)).toBeNull();
    expect(suggestedEntryTime(session({ sessionDate: '2026-11-26', startedAt: '2026-11-26T21:00', endedAt: null }), [], now)).toBeNull();
  });

  it('starts at the session’s start for a session written up later, then just after the last entry', () => {
    expect(suggestedEntryTime(past, [], now)).toBe('06:30');
    expect(suggestedEntryTime(past, [entry(2, '2026-11-20T08:41'), entry(1, '2026-11-20T08:12')], now)).toBe('08:42');
    // An ended session from yesterday is being written up too.
    expect(suggestedEntryTime(session({ sessionDate: '2026-11-26', startedAt: '2026-11-26T08:00', endedAt: '2026-11-26T09:00' }), [], now)).toBe('08:00');
  });

  it('goes past midnight from the last minute of the day, and is empty with no start and no entries', () => {
    expect(suggestedEntryTime(past, [entry(1, '2026-11-20T23:59')], now)).toBe('00:00');
    expect(suggestedEntryTime(session({ sessionDate: '2026-11-20', startedAt: null, endedAt: null }), [], now)).toBe('');
  });
});
