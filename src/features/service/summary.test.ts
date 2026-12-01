import { describe, expect, it } from 'vitest';

import type { ServiceAttempt, ServiceJob } from './repo';
import { buildProofSummary, type SummaryInput } from './summary';

const servedJob: ServiceJob = {
  id: 7,
  caseId: 1,
  caseTitle: 'Harlow v. Brennan Logistics',
  recipientName: 'Ray Castillo',
  recipientContactId: null,
  documents: 'Deposition subpoena\nNotice of deposition',
  serviceAddress: '18 Elm St, Sacramento, CA 95814',
  deadline: '2026-12-10',
  courtDate: null,
  instructions: 'Evenings only',
  status: 'served',
  servedAt: '2026-12-03T18:40',
  servedTo: 'Ray Castillo',
  servedRelationship: '',
  servedMethod: 'personal',
  servedAddress: 'Apt 4\n18 Elm St, Sacramento, CA 95814',
  servedDescription: 'Male, about 50, 5\'10", grey beard, blue work shirt',
  outcomeNotes: '',
  feeCents: 7500,
  extraFees: [],
  invoiceId: null,
  invoiceNumber: null,
  createdAt: '2026-11-27 10:00:00',
  attemptCount: 3,
  firstAttemptAt: '2026-12-01T09:15',
};

const attempts: ServiceAttempt[] = [
  { id: 1, jobId: 7, number: 1, attemptedAt: '2026-12-01T09:15', address: '18 Elm St', outcome: 'no_answer', notes: 'Car in drive', createdAt: '' },
  { id: 2, jobId: 7, number: 2, attemptedAt: '2026-12-02T19:30', address: '18 Elm St', outcome: 'not_at_address', notes: '', createdAt: '' },
  { id: 3, jobId: 7, number: 3, attemptedAt: '2026-12-03T18:40', address: '18 Elm St', outcome: 'served', notes: '', createdAt: '' },
];

const caseRecord: SummaryInput['caseRecord'] = {
  title: 'Harlow v. Brennan Logistics',
  jurisCourt: 'Superior Court',
  jurisCounty: 'Sacramento',
  jurisState: 'California',
  courtCaseNumber: '26CV004512',
  jurisdiction: '',
};

const complete: SummaryInput = {
  job: servedJob,
  attempts,
  caseRecord,
  investigatorName: 'Alex Moreno',
  licenseNumber: 'PI 28841',
};

describe('buildProofSummary', () => {
  it('sets out every fact of a complete job, with nothing missing', () => {
    const { text, missing } = buildProofSummary(complete);
    expect(missing).toEqual([]);
    expect(text).toBe(
      [
        'PROOF OF SERVICE SUMMARY',
        'Facts as recorded in PIToolkit. Check each one before signing anything.',
        '',
        'CASE',
        'Case: Harlow v. Brennan Logistics',
        'Court: Superior Court',
        'County: Sacramento',
        'State: California',
        'Court case number: 26CV004512',
        '',
        'DOCUMENTS TO BE SERVED',
        'Deposition subpoena',
        'Notice of deposition',
        '',
        'RECIPIENT',
        'Name: Ray Castillo',
        'Address given for service: 18 Elm St, Sacramento, CA 95814',
        '',
        'SERVICE',
        'Status: Served',
        'Date and time served: Thursday, December 3, 2026 at 6:40 PM',
        'Method: Personal service',
        'Address where served: Apt 4',
        '                      18 Elm St, Sacramento, CA 95814',
        'Person served: Ray Castillo',
        'Relationship to recipient: NOT RECORDED',
        'Description of person served: Male, about 50, 5\'10", grey beard, blue work shirt',
        '',
        'ATTEMPTS (3)',
        '1. Tuesday, December 1, 2026 at 9:15 AM',
        '   Address: 18 Elm St',
        '   Outcome: No answer',
        '   Notes: Car in drive',
        '2. Wednesday, December 2, 2026 at 7:30 PM',
        '   Address: 18 Elm St',
        '   Outcome: Not at address',
        '3. Thursday, December 3, 2026 at 6:40 PM',
        '   Address: 18 Elm St',
        '   Outcome: Served',
        '',
        'SERVER',
        'Name: Alex Moreno',
        'License number: PI 28841',
      ].join('\n'),
    );
  });

  it('lists each missing fact by name, at the top and in place of the blank', () => {
    const { text, missing } = buildProofSummary({
      job: {
        ...servedJob,
        documents: '  ',
        servedMethod: 'substituted',
        servedTo: '',
        servedDescription: '',
        servedRelationship: '',
      },
      attempts: [{ ...attempts[0], address: '' }],
      caseRecord: { ...caseRecord, jurisCourt: '', courtCaseNumber: '' },
      investigatorName: null,
      licenseNumber: '   ',
    });
    expect(missing).toEqual([
      'Court',
      'Court case number',
      'The documents served',
      'Name of the person served',
      'Relationship of the person served to the recipient',
      'Description of the person served',
      'Address of attempt 1',
      'Server’s name (set it in Settings)',
      'Server’s license number (set it in Settings)',
    ]);
    expect(text).toContain('MISSING FROM THE RECORD (9)\n- Court\n- Court case number\n');
    // Each one says where it is filled in.
    expect(buildProofSummary({
      job: { ...servedJob, documents: '  ', servedMethod: 'substituted', servedTo: '', servedDescription: '', servedRelationship: '' },
      attempts: [{ ...attempts[0], address: '' }],
      caseRecord: { ...caseRecord, jurisCourt: '', courtCaseNumber: '' },
      investigatorName: null,
      licenseNumber: '   ',
    }).gaps.map((gap) => [gap.place, gap.attemptNumber ?? null])).toEqual([
      ['case', null],
      ['case', null],
      ['job', null],
      ['service', null],
      ['service', null],
      ['service', null],
      ['attempt', 1],
      ['settings', null],
      ['settings', null],
    ]);
    expect(text).toContain('Court: NOT RECORDED');
    expect(text).toContain('DOCUMENTS TO BE SERVED\nNOT RECORDED');
    expect(text).toContain('Relationship to recipient: NOT RECORDED');
    expect(text).toContain('   Address: NOT RECORDED');
    expect(text).toContain('SERVER\nName: NOT RECORDED\nLicense number: NOT RECORDED');
    expect(text).not.toMatch(/: *$/m);
  });

  it('does not ask for a person served or a description when service was by mail', () => {
    const { missing, text } = buildProofSummary({
      ...complete,
      job: { ...servedJob, servedMethod: 'mail', servedTo: '', servedDescription: '' },
    });
    expect(missing).toEqual([]);
    expect(text).toContain('Method: Mail');
    expect(text).toContain('Person served: NOT RECORDED');
  });

  it('says service has not been recorded for an open job, and leaves out stored service details', () => {
    const { missing, text } = buildProofSummary({ ...complete, job: { ...servedJob, status: 'open' } });
    expect(missing).toEqual(['Service has not been recorded']);
    expect(text).toContain('Status: Open');
    expect(text).not.toContain('Date and time served');
  });

  it('gives the diligence notes for a job not served', () => {
    const { missing, text } = buildProofSummary({
      ...complete,
      job: { ...servedJob, status: 'not_served', outcomeNotes: 'Three attempts; neighbour says he moved.' },
    });
    expect(missing).toEqual([]);
    expect(text).toContain('Status: Not served\nEfforts made (diligence): Three attempts; neighbour says he moved.');
  });

  it('shows the free-text jurisdiction of an older case and still lists court, county and state as missing', () => {
    const { missing, text } = buildProofSummary({
      ...complete,
      caseRecord: { ...caseRecord, jurisCourt: '', jurisCounty: '', jurisState: '', jurisdiction: 'Placer County' },
    });
    expect(missing).toEqual(['Court', 'County', 'State']);
    expect(text).toContain('Jurisdiction (as first entered on the case): Placer County');
  });

  it('notes service after the serve-by date and says when no attempts were recorded', () => {
    const { text } = buildProofSummary({
      ...complete,
      job: { ...servedJob, deadline: '2026-12-02' },
      attempts: [],
    });
    expect(text).toContain('Serve-by date: Wednesday, December 2, 2026 (service was after this date)');
    expect(text).toContain('ATTEMPTS (0)\nNo attempts were recorded.');
  });

  it('prints typed values exactly, including spacing', () => {
    const { text } = buildProofSummary({
      ...complete,
      job: { ...servedJob, servedDescription: '  Female,  30s ' },
    });
    expect(text).toContain('Description of person served:   Female,  30s \n');
  });

  it('leaves out the notes on each attempt when asked, keeping the attempts themselves', () => {
    const { text, missing } = buildProofSummary({ ...complete, includeAttemptNotes: false });
    expect(text).not.toContain('Car in drive');
    expect(text).not.toContain('Notes:');
    expect(text).toContain('1. Tuesday, December 1, 2026 at 9:15 AM\n   Address: 18 Elm St\n   Outcome: No answer\n2.');
    expect(missing).toEqual([]);
    // Notes on the outcome of a job that was not served are not attempt notes, and stay.
    const notServed = buildProofSummary({
      ...complete,
      includeAttemptNotes: false,
      job: { ...servedJob, status: 'not_served', outcomeNotes: 'Moved out in October.' },
    });
    expect(notServed.text).toContain('Efforts made (diligence): Moved out in October.');
    expect(buildProofSummary({ ...complete, includeAttemptNotes: true }).text).toContain('   Notes: Car in drive');
  });
});
