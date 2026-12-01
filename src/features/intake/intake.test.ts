import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDb } from '../../lib/db';
import { listCaseFiles, PREVIEW_CASES_FOLDER } from '../../lib/files';
import { getCase, listCases } from '../../shared/cases';
import { createContact, listContacts } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import type { ParsedEmail } from './email';
import {
  defaultIo,
  findSenderContact,
  newProgress,
  runIntake,
  stripSubjectPrefixes,
  type IntakeIo,
  type IntakePlan,
} from './intake';
import { listCaseEmails } from './repo';

describe('stripSubjectPrefixes', () => {
  it.each([
    ['RE: Harlow subpoena', 'Harlow subpoena'],
    ['FW: Harlow subpoena', 'Harlow subpoena'],
    ['Fwd: Harlow subpoena', 'Harlow subpoena'],
    ['RE: FW: re: fwd:  Harlow subpoena', 'Harlow subpoena'],
    ['Re : Harlow', 'Harlow'],
    ['RE[2]: Harlow', 'Harlow'],
    ['  re:re:Harlow  ', 'Harlow'],
    ['Harlow v. Brennan', 'Harlow v. Brennan'],
    ['Recall: Harlow', 'Recall: Harlow'],
    ['Fwding instructions', 'Fwding instructions'],
    ['RE: ', ''],
    ['', ''],
  ])('%j becomes %j', (subject, title) => {
    expect(stripSubjectPrefixes(subject)).toBe(title);
  });
});

// Every test starts with an empty database and a unique folder location, so
// the simulated folders (kept for the life of the test file) never collide.
let n = 0;
let parent: string;

beforeEach(async () => {
  await createTestDb();
  n += 1;
  parent = PREVIEW_CASES_FOLDER;
});

describe('findSenderContact', () => {
  it('matches the sender by email, ignoring case and spaces', async () => {
    const dana = await createContact({ name: 'Dana Whitfield', email: 'DWhitfield@MarlowPierce.example', isClient: true });
    expect((await findSenderContact(' dwhitfield@marlowpierce.EXAMPLE '))?.id).toBe(dana.id);
  });

  it('does not match a contact whose email only contains the sender’s', async () => {
    await createContact({ name: 'Someone', email: 'xdana@firm.example' });
    expect(await findSenderContact('dana@firm.example')).toBeNull();
  });

  it('prefers a client when two contacts share the email', async () => {
    await createContact({ name: 'Not client', email: 'a@b.example' });
    const client = await createContact({ name: 'Client', email: 'A@B.example', isClient: true });
    expect((await findSenderContact('a@b.example'))?.id).toBe(client.id);
  });

  it('matches nothing for a blank sender', async () => {
    await createContact({ name: 'No email' });
    expect(await findSenderContact('')).toBeNull();
  });
});

const bytes = (text: string) => new TextEncoder().encode(text);

function plan(overrides: Partial<IntakePlan> = {}): IntakePlan {
  const email: ParsedEmail = {
    subject: 'RE: Harlow subpoena',
    senderName: 'Dana Whitfield',
    senderEmail: 'dana@firm.example',
    sentAt: '2026-11-20T09:30',
    bodyText: 'Please serve.',
    attachments: [
      { name: 'Subpoena.pdf', bytes: bytes('pdf one') },
      { name: 'Notice.pdf', bytes: bytes('pdf two') },
    ],
    skippedAttachments: [],
  };
  return {
    title: `Harlow subpoena ${n}`,
    folder: { mode: 'create', parentFolder: parent, existingFolder: '' },
    caseType: 'civil',
    services: ['service_of_process', 'locate'],
    dueDate: '2026-12-01',
    client: { kind: 'new', name: 'Dana Whitfield', email: 'dana@firm.example' },
    emailFile: { name: 'RE_ Harlow subpoena.msg', bytes: bytes('the email') },
    email,
    ...overrides,
  };
}

function io(overrides: Partial<IntakeIo> = {}): IntakeIo & { runHooks: ReturnType<typeof vi.fn> } {
  return { ...defaultIo, runHooks: vi.fn(async () => {}), ...overrides } as IntakeIo & { runHooks: ReturnType<typeof vi.fn> };
}

describe('runIntake', () => {
  it('creates the folder, client, case, files and intake record, in that order', async () => {
    const order: string[] = [];
    const spy = io({
      resolveFolder: async (...args) => (order.push('folder'), defaultIo.resolveFolder(...args)),
      createContact: async (...args) => (order.push('contact'), defaultIo.createContact(...args)),
      createCase: async (...args) => (order.push('case'), defaultIo.createCase(...args)),
      saveFile: async (folder, name, data) => (order.push(`save ${name}`), defaultIo.saveFile(folder, name, data)),
      recordIntakeEmail: async (input) => (order.push('record'), defaultIo.recordIntakeEmail(input)),
    });
    const progress = newProgress();
    const outcome = await runIntake(plan(), progress, spy);

    expect(outcome.complete).toBe(true);
    expect(outcome.byHand).toEqual([]);
    expect(order).toEqual(['folder', 'contact', 'case', 'save RE_ Harlow subpoena.msg', 'save Subpoena.pdf', 'save Notice.pdf', 'record']);

    const record = (await getCase(progress.caseId!))!;
    expect(record).toMatchObject({
      title: `Harlow subpoena ${n}`,
      folderPath: `${parent}\\Harlow subpoena ${n}`,
      caseType: 'civil',
      services: ['service_of_process', 'locate'],
      dueDate: '2026-12-01',
    });
    const [client] = await listContacts({ search: 'dana@firm.example' });
    expect(client).toMatchObject({ name: 'Dana Whitfield', email: 'dana@firm.example', isClient: true, kind: 'person' });
    expect(record.clientContactId).toBe(client.id);

    expect((await listCaseFiles(record.folderPath)).map((f) => f.name).sort()).toEqual(
      ['Notice.pdf', 'RE_ Harlow subpoena.msg', 'Subpoena.pdf'].sort(),
    );
    expect(await listCaseEmails(record.id)).toMatchObject([
      {
        fileName: 'RE_ Harlow subpoena.msg',
        subject: 'RE: Harlow subpoena',
        senderName: 'Dana Whitfield',
        senderEmail: 'dana@firm.example',
        sentAt: '2026-11-20T09:30',
        isIntake: true,
      },
    ]);
    // Other features hear about each of the three saved files.
    expect(spy.runHooks).toHaveBeenCalledTimes(3);
  });

  it('uses an existing contact and creates no new one', async () => {
    const dana = await createContact({ name: 'Dana', email: 'dana@firm.example', isClient: true });
    const progress = newProgress();
    await runIntake(plan({ client: { kind: 'existing', contactId: dana.id } }), progress, io());
    expect((await getCase(progress.caseId!))?.clientContactId).toBe(dana.id);
    expect(await listContacts()).toHaveLength(1);
  });

  it('creates nothing when the folder step fails, and says so', async () => {
    const outcome = await runIntake(
      plan({ folder: { mode: 'create', parentFolder: 'Q:\\Offline', existingFolder: '' } }),
      newProgress(),
      io(),
    );
    expect(outcome.nothingDone).toBe(true);
    expect(outcome.steps[0]).toMatchObject({ status: 'failed', label: 'Create the case folder' });
    expect(outcome.steps[0].detail).toMatch(/cannot be reached/);
    expect(outcome.steps.slice(1).every((step) => step.status === 'not-done')).toBe(true);
    expect(await listCases()).toEqual([]);
    expect(await listContacts()).toEqual([]);
  });

  it('says exactly what was done when the case cannot be created, and finishes on "Try again"', async () => {
    let failCase = true;
    const spy = io({
      createCase: async (input) => {
        if (failCase) throw new Error('The database is busy.');
        return defaultIo.createCase(input);
      },
    });
    const thePlan = plan();
    const progress = newProgress();
    const first = await runIntake(thePlan, progress, spy);

    expect(first.complete).toBe(false);
    expect(first.nothingDone).toBe(false);
    expect(first.steps.map((s) => [s.label, s.status])).toEqual([
      [`Create the case folder "${parent}\\Harlow subpoena ${n}"`, 'done'],
      ['Add Dana Whitfield as a new client', 'done'],
      [`Create the case "Harlow subpoena ${n}"`, 'failed'],
      ['Save the email into the case folder', 'not-done'],
      ['Save the attachment "Subpoena.pdf"', 'not-done'],
      ['Save the attachment "Notice.pdf"', 'not-done'],
      ["List the email on the case's Emails tab", 'not-done'],
    ]);
    expect(first.steps[2].detail).toBe('The database is busy.');
    expect(first.byHand.join(' ')).toContain(`"Link an existing folder" and choose "${parent}\\Harlow subpoena ${n}"`);
    expect(first.byHand.join(' ')).toContain('Dana Whitfield was added as a client');
    expect(await listCases()).toEqual([]);

    failCase = false;
    const second = await runIntake(thePlan, progress, spy);
    expect(second.complete).toBe(true);
    // Nothing done the first time is done again: one folder, one contact, one case.
    expect(await listContacts()).toHaveLength(1);
    expect(await listCases()).toHaveLength(1);
    expect((await listCases())[0].clientContactId).toBe((await listContacts())[0].id);
  });

  it('carries on past a failed attachment, reports it, and saves only it on "Try again"', async () => {
    let failNotice = true;
    const saved: string[] = [];
    const spy = io({
      saveFile: async (folder, name, data) => {
        if (name === 'Notice.pdf' && failNotice) throw new Error('The network drive stopped responding.');
        saved.push(name);
        return defaultIo.saveFile(folder, name, data);
      },
    });
    const thePlan = plan();
    const progress = newProgress();
    const first = await runIntake(thePlan, progress, spy);

    expect(first.steps.find((s) => s.label === 'Save the attachment "Notice.pdf"')).toMatchObject({
      status: 'failed',
      detail: 'The network drive stopped responding.',
    });
    expect(first.steps.filter((s) => s.status !== 'done')).toHaveLength(1);
    expect(first.byHand).toEqual([`Not saved into the case folder: "Notice.pdf". Drag it from Outlook onto the case's Files tab.`]);
    expect((await listCaseEmails(progress.caseId!))[0].isIntake).toBe(true);

    failNotice = false;
    const second = await runIntake(thePlan, progress, spy);
    expect(second.complete).toBe(true);
    expect(saved).toEqual(['RE_ Harlow subpoena.msg', 'Subpoena.pdf', 'Notice.pdf']);
    // Hooks ran once per file across both tries.
    expect(spy.runHooks).toHaveBeenCalledTimes(3);
  });

  it('when the email cannot be listed, says the file is safe and lists it on "Try again"', async () => {
    let fail = true;
    const spy = io({
      recordIntakeEmail: async (input) => {
        if (fail) throw new Error('Database locked.');
        return defaultIo.recordIntakeEmail(input);
      },
    });
    const thePlan = plan();
    const progress = newProgress();
    const first = await runIntake(thePlan, progress, spy);
    expect(first.steps.at(-1)).toMatchObject({ status: 'failed', detail: 'Database locked.' });
    expect(first.byHand).toEqual([
      `The email is safe in the case folder as "RE_ Harlow subpoena.msg" but is not listed on the case's Emails tab. Nothing is lost; "Try again" lists it.`,
    ]);
    expect(await listCaseEmails(progress.caseId!)).toEqual([]);

    fail = false;
    expect((await runIntake(thePlan, progress, spy)).complete).toBe(true);
    expect(await listCaseEmails(progress.caseId!)).toHaveLength(1);
    expect(await listCaseFiles((await getCase(progress.caseId!))!.folderPath)).toHaveLength(3);
  });

  it('creates the case without its client if the contact fails, then adds the client on "Try again"', async () => {
    let fail = true;
    const spy = io({
      createContact: async (input) => {
        if (fail) throw new Error('Contacts are unavailable.');
        return defaultIo.createContact(input);
      },
    });
    const thePlan = plan();
    const progress = newProgress();
    const first = await runIntake(thePlan, progress, spy);
    expect(first.steps[1]).toMatchObject({ label: 'Add Dana Whitfield as a new client', status: 'failed' });
    expect(first.steps.filter((s) => s.status !== 'done')).toHaveLength(1);
    expect(first.byHand[0]).toMatch(/The client was not added/);
    expect((await getCase(progress.caseId!))?.clientContactId).toBeNull();

    fail = false;
    expect((await runIntake(thePlan, progress, spy)).complete).toBe(true);
    expect((await getCase(progress.caseId!))?.clientContactId).toBe((await listContacts())[0].id);
    expect(await listCases()).toHaveLength(1);
  });

  it.each([
    ['case', /^SELECT c\.id, c\.title/],
    ['contact', /^SELECT c\.id, c\.kind/],
  ])('does not add a second %s on "Try again" when the first was saved but could not be read back', async (_, readBack) => {
    // The new row's read-back fails once; the email file fails to save, so there is something to try again.
    const db = await getDb();
    const select = db.select.bind(db);
    let failRead = true;
    vi.spyOn(db, 'select').mockImplementation(async (sql, params) => {
      if (failRead && readBack.test(sql.trim())) {
        failRead = false;
        throw new Error('database is locked');
      }
      return select(sql, params);
    });
    let failSave = true;
    const spy = io({
      saveFile: async (folder, name, data) => {
        if (failSave && name.endsWith('.msg')) throw new Error('The network drive is not answering.');
        return defaultIo.saveFile(folder, name, data);
      },
    });
    const thePlan = plan();
    const progress = newProgress();

    const first = await runIntake(thePlan, progress, spy);
    expect(failRead).toBe(false);
    expect(first.complete).toBe(false);
    expect(first.steps.filter((s) => s.status !== 'done').map((s) => s.label)).toEqual([
      'Save the email into the case folder',
      "List the email on the case's Emails tab",
    ]);

    failSave = false;
    expect((await runIntake(thePlan, progress, spy)).complete).toBe(true);
    const cases = await listCases();
    const contacts = await listContacts();
    expect(cases).toHaveLength(1);
    expect(contacts).toHaveLength(1);
    expect(cases[0].clientContactId).toBe(contacts[0].id);
    expect(await listCaseEmails(cases[0].id)).toHaveLength(1);
  });

  it('reports the name a file was saved under when it differs', async () => {
    const outcome = await runIntake(
      plan({
        emailFile: { name: 'Subpoena.pdf.msg', bytes: bytes('x') },
        email: { ...plan().email, attachments: [{ name: 'Subpoena.pdf', bytes: bytes('a') }, { name: 'subpoena.PDF', bytes: bytes('b') }] },
      }),
      newProgress(),
      io(),
    );
    expect(outcome.complete).toBe(true);
    expect(outcome.steps.find((s) => s.label === 'Save the attachment "subpoena.PDF"')?.detail).toBe('saved as "subpoena (2).PDF"');
  });
});
