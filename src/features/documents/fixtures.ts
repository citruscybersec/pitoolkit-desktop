// Realistic records for this feature's tests, made through the other
// features' own repos so the data is exactly what the app would hold.
// Test-only: never imported by the app. Every name is made up.

import {
  BUSINESS_ADDRESS,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  BUSINESS_PHONE,
  INVESTIGATOR_NAME,
  LICENSE_NUMBER,
  setSetting,
} from '../../lib/settings';
import { createCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import {
  addInvoiceLine,
  createExpense,
  createInvoice,
  createTimeEntry,
  markInvoiceSent,
  updateInvoiceDetails,
} from '../billing/repo';
import { createEvidence, linkFiles, type EvidenceInput } from '../evidence/repo';
import { addAttempt, createJob, markNotServed, recordService } from '../service/repo';
import { addEntry, createSession } from '../surveillance/repo';

export async function seedBusiness(): Promise<void> {
  await setSetting(BUSINESS_NAME, 'Northgate Investigations');
  await setSetting(INVESTIGATOR_NAME, 'Jane Q. Smith');
  await setSetting(LICENSE_NUMBER, 'PI 28841');
  await setSetting(BUSINESS_ADDRESS, '410 J Street, Suite 200\nSacramento, CA 95814');
  await setSetting(BUSINESS_PHONE, '(916) 555-0110');
  await setSetting(BUSINESS_EMAIL, 'jane@northgate.example');
}

export interface SeededCase {
  caseId: number;
  folderPath: string;
  clientId: number;
  servedJobId: number;
  notServedJobId: number;
  sentInvoiceId: number;
  draftInvoiceId: number;
}

const evidence = (input: Partial<EvidenceInput> & Pick<EvidenceInput, 'kind' | 'title'>): EvidenceInput => ({
  description: '',
  collectedAt: null,
  location: '',
  source: '',
  surveillanceSessionId: null,
  siteLighting: '',
  siteTraffic: '',
  siteMeasurements: '',
  ...input,
});

/**
 * A case with everything the documents draw on: a client with an address,
 * court details, two surveillance sessions (one running past midnight),
 * several evidence items with files, a served job and a job not served, and
 * a sent invoice with time, an expense, a service fee and a discount line,
 * plus a draft invoice.
 */
export async function seedCase(options: { entriesPerSession?: number } = {}): Promise<SeededCase> {
  const firm = await createContact({
    kind: 'organisation',
    name: 'Marlow & Pierce LLP',
    address: '1200 K Street, Suite 400\nSacramento, CA 95814',
    isClient: true,
  });
  const folderPath = 'Z:\\Cases\\Harlow v. Brennan Logistics';
  const record = await createCase({
    title: 'Harlow v. Brennan Logistics',
    folderPath,
    caseType: 'insurance_defense',
    services: ['surveillance', 'background_check'],
    clientContactId: firm.id,
    clientReference: 'MP-2026-118',
    jurisState: 'California',
    jurisCounty: 'Sacramento',
    jurisCourt: 'Superior Court of California',
    courtCaseNumber: '26CV004512',
    summary: 'Surveillance of the claimant, and service of a deposition subpoena on the former warehouse manager.',
  });
  const caseId = record.id;

  // Surveillance: two sessions; the second runs past midnight.
  const first = await createSession({
    caseId,
    sessionDate: '2026-11-20',
    startedAt: '2026-11-20T06:30',
    endedAt: '2026-11-20T14:00',
    subject: 'Robert Harlow',
    location: '2217 Fair Oaks Blvd, Sacramento',
    investigator: 'Jane Q. Smith',
    conditions: 'Clear, 54°F',
    summary: 'The subject left home once, drove to a hardware store and carried two bags of cement to his truck.',
  });
  const firstEntries = [
    ['2026-11-20T06:30', 'Arrived and set up across the street. Subject’s white Ford F-150 in the driveway.', 'Fair Oaks Blvd'],
    ['2026-11-20T08:12', 'Subject left the house carrying a coffee cup and walked to the truck without a limp.', ''],
    ['2026-11-20T08:15', 'Subject drove away. Followed at a distance.', ''],
    ['2026-11-20T08:41', 'Subject parked at Ace Hardware & Supply and went inside.', '3400 Arden Way'],
    ['2026-11-20T09:05', 'Subject carried two 60 lb bags of cement to the truck bed, one at a time.', '3400 Arden Way'],
  ];
  for (let n = 0; n < (options.entriesPerSession ?? firstEntries.length); n += 1) {
    const [occurredAt, observation, location] = firstEntries[n % firstEntries.length];
    await addEntry({ sessionId: first.id, occurredAt, observation: n < firstEntries.length ? observation : `${observation} (${n})`, location });
  }
  const second = await createSession({
    caseId,
    sessionDate: '2026-11-24',
    startedAt: '2026-11-24T21:00',
    endedAt: '2026-11-25T01:30',
    subject: 'Robert Harlow',
    location: 'Rio Linda Sports Bar, 6500 Front St',
    investigator: 'Jane Q. Smith',
    conditions: 'Dark, light rain',
    summary: '',
  });
  await addEntry({ sessionId: second.id, occurredAt: '2026-11-24T21:10', observation: 'Subject arrived and played pool for about an hour.', location: '' });
  await addEntry({ sessionId: second.id, occurredAt: '2026-11-25T00:45', observation: 'Subject left and drove home.', location: '' });

  // Evidence.
  const video = await createEvidence(
    caseId,
    evidence({
      kind: 'video',
      title: 'Video of the subject lifting cement bags',
      collectedAt: '2026-11-20T09:05',
      location: '3400 Arden Way, Sacramento',
      source: 'Recorded by Jane Q. Smith',
      description: 'Two clips, 1 min 40 s in all.',
      surveillanceSessionId: first.id,
    }),
  );
  await linkFiles(video.id, ['IMG_0412.MOV', 'IMG_0413.MOV']);
  await createEvidence(
    caseId,
    evidence({
      kind: 'social_media',
      title: 'Facebook post about a fishing trip',
      collectedAt: '2026-11-18',
      source: 'https://www.facebook.com/robert.harlow.5/posts/1234567890',
      description: 'Posted 2026-11-15: “Best weekend on the river in years!” with three photos.',
    }),
  );
  await createEvidence(
    caseId,
    evidence({
      kind: 'site_survey',
      title: 'Loading dock where the injury was reported',
      collectedAt: '2026-11-21T15:30',
      location: 'Brennan Logistics, Dock 4',
      siteLighting: 'Two working floodlights; one out.',
      siteTraffic: 'Forklifts every few minutes during the day shift.',
      siteMeasurements: 'Dock edge 48 in high; ramp 14 ft long.',
    }),
  );

  // Service: one served after two attempts, one not served.
  const served = await createJob(caseId, {
    recipientName: 'Martin Okafor',
    recipientContactId: null,
    documents: 'Deposition subpoena for personal appearance\nNotice of deposition',
    serviceAddress: '88 Elm Court, Elk Grove, CA 95624',
    deadline: '2026-11-30',
    courtDate: '2026-12-18',
    instructions: '',
    feeCents: 7500,
  });
  await addAttempt(served.id, { attemptedAt: '2026-11-21T18:05', address: '88 Elm Court, Elk Grove, CA 95624', outcome: 'no_answer', notes: 'Lights on, no answer. Left no card.' });
  await addAttempt(served.id, { attemptedAt: '2026-11-22T07:40', address: '88 Elm Court, Elk Grove, CA 95624', outcome: 'served', notes: '' });
  await recordService(served.id, {
    servedAt: '2026-11-22T07:40',
    servedTo: 'Martin Okafor',
    servedRelationship: '',
    servedMethod: 'personal',
    servedAddress: '88 Elm Court, Elk Grove, CA 95624',
    servedDescription: 'Male, about 50, 5 ft 10 in, gray hair, glasses.',
  });
  const notServed = await createJob(caseId, {
    recipientName: 'Dana Ruiz',
    recipientContactId: null,
    documents: 'Records subpoena',
    serviceAddress: '19 Birch Lane, Folsom, CA 95630',
    deadline: null,
    courtDate: null,
    instructions: '',
    feeCents: 0,
  });
  await addAttempt(notServed.id, { attemptedAt: '2026-11-23T10:00', address: '19 Birch Lane, Folsom, CA 95630', outcome: 'not_at_address', notes: 'Neighbor said she moved out in October.' });
  await markNotServed(notServed.id, 'Neighbor said she moved out in October. No forwarding address found.');

  // Billing: a sent invoice with time, an expense, the service fee and a discount; and a draft.
  const time = await createTimeEntry(caseId, { workDate: '2026-11-20', minutes: 450, description: 'Surveillance at the subject’s home and the hardware store', rateCents: 8500, billable: true });
  const time2 = await createTimeEntry(caseId, { workDate: '2026-11-24', minutes: 270, description: 'Evening surveillance', rateCents: 8500, billable: true });
  const expense = await createExpense(caseId, { expenseDate: '2026-11-20', description: 'Mileage, 64 miles', amountCents: 4480, billable: true });
  const sent = await createInvoice(caseId, { timeIds: [time.id, time2.id], expenseIds: [expense.id], serviceJobIds: [served.id] });
  await addInvoiceLine(sent.invoiceId, { description: 'Courtesy discount', amountCents: -5000 });
  await updateInvoiceDetails(sent.invoiceId, {
    number: sent.number,
    issueDate: '2026-11-26',
    dueDate: '2026-12-26',
    billToContactId: firm.id,
    billToName: 'Marlow & Pierce LLP',
    notes: 'Please pay by check to Northgate Investigations.\nThank you for your business.',
  });
  await markInvoiceSent(sent.invoiceId);

  const later = await createTimeEntry(caseId, { workDate: '2026-11-26', minutes: 30, description: 'Report writing', rateCents: 8500, billable: true });
  const draft = await createInvoice(caseId, { timeIds: [later.id], expenseIds: [], serviceJobIds: [] });

  return {
    caseId,
    folderPath,
    clientId: firm.id,
    servedJobId: served.id,
    notServedJobId: notServed.id,
    sentInvoiceId: sent.invoiceId,
    draftInvoiceId: draft.invoiceId,
  };
}
