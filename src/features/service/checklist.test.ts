import { describe, expect, it } from 'vitest';

import { proofChecklist } from './checklist';
import type { ServiceJob } from './repo';
import { buildProofSummary, type SummaryInput } from './summary';

const newJob: ServiceJob = {
  id: 3,
  caseId: 9,
  caseTitle: 'Bare case',
  recipientName: 'Jordan Reyes',
  recipientContactId: null,
  documents: '',
  serviceAddress: '',
  deadline: null,
  courtDate: null,
  instructions: '',
  status: 'open',
  servedAt: null,
  servedTo: '',
  servedRelationship: '',
  servedMethod: '',
  servedAddress: '',
  servedDescription: '',
  outcomeNotes: '',
  feeCents: 7500,
  extraFees: [],
  invoiceId: null,
  invoiceNumber: null,
  createdAt: '2026-11-27 10:00:00',
  attemptCount: 0,
  firstAttemptAt: null,
};

/** A bare case with no court details, and no name or license number in Settings. */
const bare: SummaryInput = {
  job: newJob,
  attempts: [],
  caseRecord: { title: 'Bare case', jurisCourt: '', jurisCounty: '', jurisState: '', courtCaseNumber: '', jurisdiction: '' },
  investigatorName: null,
  licenseNumber: null,
};

const checklistFor = (input: SummaryInput) => proofChecklist(buildProofSummary(input).gaps, input.job);

describe('proofChecklist', () => {
  it('gives a new job on a bare case a short list, each item with where to fill it in', () => {
    const items = checklistFor(bare);
    expect(items.map((item) => [item.text, item.action])).toEqual([
      [
        'The case’s court, county, state and court case number',
        { kind: 'link', to: '/cases/9/overview?edit=details', label: 'Add them to the case' },
      ],
      ['The documents to serve', { kind: 'editJob', label: 'Edit job' }],
      ['Who was served, when, where and how', { kind: 'recordService', label: 'Record service' }],
      ['Your name and license number, as the server', { kind: 'link', to: '/settings?section=business', label: 'Add in Settings' }],
    ]);
  });

  it('does not list facts that only exist once a job is served while it is open', () => {
    const texts = checklistFor(bare).map((item) => item.text).join(' | ');
    expect(texts).not.toMatch(/Date and time|Method|person served|Address where/i);
  });

  it('lists every fact that is truly missing once the job is served', () => {
    const served: SummaryInput = {
      ...bare,
      job: { ...newJob, status: 'served', servedMethod: 'substituted', documents: 'Subpoena', servedAt: '2026-12-03T18:40' },
      attempts: [
        { id: 1, jobId: 3, number: 1, attemptedAt: '2026-12-01T09:15', address: '', outcome: 'no_answer', notes: '', createdAt: '' },
      ],
      investigatorName: 'Alex Moreno',
    };
    const items = checklistFor(served);
    expect(items.map((item) => item.text)).toEqual([
      'The case’s court, county, state and court case number',
      'Service details: Address where the papers were served, name of the person served, relationship of the person served to the recipient and description of the person served',
      'The address of attempt 1',
      'Your license number, as the server',
    ]);
    expect(items[1].action).toEqual({ kind: 'recordService', label: 'Edit service details' });
    expect(items[2].action).toEqual({ kind: 'editAttempt', attemptNumber: 1, label: 'Edit attempt 1' });
    // Every missing fact of the summary appears in the checklist.
    for (const name of buildProofSummary(served).missing) {
      const word = name.replace(/ \(set it in Settings\)$/, '').replace(/^Server’s /, '').toLowerCase();
      expect(items.some((item) => item.text.toLowerCase().includes(word.replace(/^address of /, 'address of '))), name).toBe(true);
    }
  });

  it('says how to add the notes of a job that was not served', () => {
    const items = checklistFor({ ...bare, job: { ...newJob, status: 'not_served', documents: 'Subpoena' }, investigatorName: 'A', licenseNumber: 'B' });
    expect(items.at(-1)).toEqual({
      key: 'outcome-Notes on the efforts made to serve',
      text: 'Notes on the efforts made to serve. To add them, reopen the job and mark it as not served again.',
      action: null,
    });
  });

  it('is empty when everything is recorded, and names one court fact on its own', () => {
    const complete: SummaryInput = {
      ...bare,
      job: { ...newJob, documents: 'Subpoena' },
      caseRecord: { title: 'Bare case', jurisCourt: 'Superior Court', jurisCounty: 'Placer', jurisState: 'CA', courtCaseNumber: '', jurisdiction: '' },
      investigatorName: 'A',
      licenseNumber: 'B',
    };
    expect(checklistFor(complete).map((item) => [item.text, item.action && item.action.label])).toEqual([
      ['The case’s court case number', 'Add it to the case'],
      ['Who was served, when, where and how', 'Record service'],
    ]);
    expect(checklistFor({ ...complete, job: { ...complete.job, status: 'cancelled' }, caseRecord: { ...complete.caseRecord, courtCaseNumber: '1' } })).toEqual([]);
  });
});
