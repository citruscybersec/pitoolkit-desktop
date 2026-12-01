// Starting a case from an email: the title, the client match, and the steps
// that create the folder, contact, case, files and email record.
//
// There are no transactions, so the steps run in a fixed order and record
// their progress. If one fails, what was done stays done, the PI is told
// exactly which steps were and were not done, and "Try again" carries on
// from the first step that is not done, without repeating any.

import { runCaseFileSavedHooks } from '../../app/registry';
import { errorMessage } from '../../lib/errors';
import { saveDroppedFile, type SavedFile } from '../../lib/files';
import { arrivalKey, leaveArrivalNotice } from '../../shared/arrivalNotice';
import { CaseSavedButNotReadError, createCase, updateCase, type CaseService, type CaseType } from '../../shared/cases';
import { resolveCaseFolder, type CaseFolderChoice } from '../../shared/CaseFolderChooser';
import { ContactSavedButNotReadError, createContact, listContacts, type Contact } from '../../shared/contacts';
import { markIntakeFile } from './hook';
import type { ParsedEmail } from './parse';
import { recordIntakeEmail } from './repo';

const PREFIX = /^\s*(?:re|fwd?)\s*(?:\[\d+\])?\s*:\s*/i;

/** The subject without any `RE:`, `FW:` or `FWD:` prefixes, however many and in any mix. */
export function stripSubjectPrefixes(subject: string): string {
  let text = subject.trim();
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(PREFIX, '');
  }
  return text.trim();
}

/** The contact whose email is the sender's, ignoring case and spaces. A client is preferred. */
export async function findSenderContact(senderEmail: string): Promise<Contact | null> {
  const wanted = senderEmail.trim().toLowerCase();
  if (wanted === '') return null;
  const matches = (await listContacts({ search: wanted })).filter((contact) => contact.email.trim().toLowerCase() === wanted);
  return matches.find((contact) => contact.isClient) ?? matches[0] ?? null;
}

export type IntakeClient = { kind: 'existing'; contactId: number | null } | { kind: 'new'; name: string; email: string };

export interface IntakePlan {
  title: string;
  folder: CaseFolderChoice;
  caseType: CaseType;
  services: CaseService[];
  /** `YYYY-MM-DD` or `''`. */
  dueDate: string;
  client: IntakeClient;
  emailFile: { name: string; bytes: Uint8Array };
  email: ParsedEmail;
}

/** What has been done so far. Start with `newProgress()` and pass the same object to each try. */
export interface IntakeProgress {
  folderPath: string | null;
  folderCreated: boolean;
  /** Set once the client is settled: the chosen or created contact, or `null` for none. */
  clientContactId: number | null | undefined;
  /** The case has the client set (only matters when the client was created after the case). */
  caseHasClient: boolean;
  caseId: number | null;
  savedEmail: SavedFile | null;
  /** By attachment index. */
  savedAttachments: (SavedFile | null)[];
  emailRecorded: boolean;
  /** Names of saved files whose other-feature hooks have run. */
  hooksRun: Set<string>;
}

export const newProgress = (): IntakeProgress => ({
  folderPath: null,
  folderCreated: false,
  clientContactId: undefined,
  caseHasClient: false,
  caseId: null,
  savedEmail: null,
  savedAttachments: [],
  emailRecorded: false,
  hooksRun: new Set(),
});

export interface IntakeStep {
  label: string;
  status: 'done' | 'failed' | 'not-done';
  /** The error, for a failed step; the saved name, when it differs. */
  detail?: string;
}

export interface IntakeOutcome {
  steps: IntakeStep[];
  /** Every step is done. */
  complete: boolean;
  /** Nothing at all was done (the first step failed): show the error, keep the form open. */
  nothingDone: boolean;
  /** How to finish by hand, one instruction per line. Empty when complete. */
  byHand: string[];
}

/** The outside world the steps touch, replaceable in tests. */
export interface IntakeIo {
  resolveFolder: typeof resolveCaseFolder;
  createContact: typeof createContact;
  createCase: typeof createCase;
  updateCase: typeof updateCase;
  saveFile: typeof saveDroppedFile;
  recordIntakeEmail: typeof recordIntakeEmail;
  runHooks: typeof runCaseFileSavedHooks;
}

export const defaultIo: IntakeIo = {
  resolveFolder: resolveCaseFolder,
  createContact,
  createCase,
  updateCase,
  saveFile: saveDroppedFile,
  recordIntakeEmail,
  runHooks: runCaseFileSavedHooks,
};

/**
 * Runs every step that is not yet done, in order: folder, client contact,
 * case, email file, each attachment, the email record. A failure of the
 * folder or the case stops the steps after it, since they need it; other
 * failures do not stop the rest. Never throws.
 */
export async function runIntake(plan: IntakePlan, progress: IntakeProgress, io: IntakeIo = defaultIo): Promise<IntakeOutcome> {
  const errors = new Map<string, string>();
  const title = plan.title.trim();
  const attachments = plan.email.attachments;
  const createdThisRun: SavedFile[] = [];

  run: {
    if (progress.folderPath === null) {
      try {
        const { folderPath, created } = await io.resolveFolder(plan.folder, title);
        progress.folderPath = folderPath;
        progress.folderCreated = created;
      } catch (error) {
        errors.set('folder', errorMessage(error));
        break run;
      }
    }
    const folderPath = progress.folderPath;

    if (progress.clientContactId === undefined) {
      if (plan.client.kind === 'existing') {
        progress.clientContactId = plan.client.contactId;
        progress.caseHasClient = true;
      } else {
        try {
          const contact = await io.createContact({
            name: plan.client.name,
            email: plan.client.email,
            kind: 'person',
            isClient: true,
          });
          progress.clientContactId = contact.id;
        } catch (error) {
          if (error instanceof ContactSavedButNotReadError) {
            // Saved but not read back: the contact exists, so the case uses it and no try adds it again.
            progress.clientContactId = error.contactId;
          } else {
            // The case can be created without its client; a later try adds the client to it.
            errors.set('client', errorMessage(error));
          }
        }
      }
    }

    if (progress.caseId === null) {
      try {
        const created = await io.createCase({
          title,
          folderPath,
          caseType: plan.caseType,
          services: plan.services,
          dueDate: plan.dueDate === '' ? null : plan.dueDate,
          clientContactId: progress.clientContactId ?? null,
        }, 'intake');
        progress.caseId = created.id;
        progress.caseHasClient = progress.clientContactId !== undefined;
        // Shown on the case's page when the PI opens it.
        if (created.warning !== undefined) leaveArrivalNotice(arrivalKey.case(created.id), created.warning);
      } catch (error) {
        if (!(error instanceof CaseSavedButNotReadError)) {
          errors.set('case', errorMessage(error));
          break run;
        }
        // Saved but not read back: the case exists, so the steps carry on with its id.
        progress.caseId = error.caseId;
        progress.caseHasClient = progress.clientContactId !== undefined;
      }
    } else if (!progress.caseHasClient && progress.clientContactId !== undefined) {
      try {
        await io.updateCase(progress.caseId, { clientContactId: progress.clientContactId });
        progress.caseHasClient = true;
      } catch (error) {
        errors.set('client', errorMessage(error));
      }
    }
    const caseId = progress.caseId;

    if (progress.savedEmail === null) {
      try {
        const saved = await io.saveFile(folderPath, plan.emailFile.name, plan.emailFile.bytes);
        // This feature records the intake email itself; its own after-save hook must leave it alone.
        markIntakeFile(caseId, saved.name);
        progress.savedEmail = saved;
        createdThisRun.push(saved);
      } catch (error) {
        errors.set('email', errorMessage(error));
      }
    }

    for (let n = 0; n < attachments.length; n += 1) {
      if (progress.savedAttachments[n]) continue;
      try {
        const saved = await io.saveFile(folderPath, attachments[n].name, attachments[n].bytes);
        progress.savedAttachments[n] = saved;
        createdThisRun.push(saved);
      } catch (error) {
        progress.savedAttachments[n] = null;
        errors.set(`attachment-${n}`, errorMessage(error));
      }
    }

    if (progress.savedEmail !== null && !progress.emailRecorded) {
      try {
        await io.recordIntakeEmail({
          caseId,
          fileName: progress.savedEmail.name,
          subject: plan.email.subject,
          senderName: plan.email.senderName,
          senderEmail: plan.email.senderEmail,
          sentAt: plan.email.sentAt,
        });
        progress.emailRecorded = true;
      } catch (error) {
        errors.set('record', errorMessage(error));
      }
    }

    // Other features (evidence, for one) hear about each saved file, as they do for a drop on the Files tab.
    const bytesOf = (file: SavedFile) =>
      file === progress.savedEmail ? plan.emailFile.bytes : attachments[progress.savedAttachments.indexOf(file)].bytes;
    await Promise.all(
      createdThisRun
        .filter((file) => !progress.hooksRun.has(file.name))
        .map((file) => {
          progress.hooksRun.add(file.name);
          return io.runHooks({ caseId, folderPath, file, bytes: bytesOf(file) });
        }),
    );
  }

  return describe(plan, progress, errors);
}

function describe(plan: IntakePlan, progress: IntakeProgress, errors: Map<string, string>): IntakeOutcome {
  const steps: IntakeStep[] = [];
  const step = (key: string, label: string, done: boolean, detail?: string) => {
    const error = errors.get(key);
    steps.push(
      done
        ? { label, status: 'done', ...(detail ? { detail } : {}) }
        : error !== undefined
          ? { label, status: 'failed', detail: error }
          : { label, status: 'not-done' },
    );
  };

  const folderPath = progress.folderPath;
  if (folderPath === null) {
    step('folder', plan.folder.mode === 'create' ? 'Create the case folder' : 'Check the linked case folder', false);
  } else {
    step('folder', progress.folderCreated ? `Create the case folder "${folderPath}"` : `Link the folder "${folderPath}"`, true);
  }
  if (plan.client.kind === 'new') {
    const clientDone = progress.clientContactId !== undefined && (progress.caseId === null || progress.caseHasClient);
    step('client', `Add ${plan.client.name} as a new client`, clientDone);
  }
  step('case', `Create the case "${plan.title.trim()}"`, progress.caseId !== null);
  const savedEmail = progress.savedEmail;
  step(
    'email',
    'Save the email into the case folder',
    savedEmail !== null,
    savedEmail && savedEmail.name !== plan.emailFile.name ? `saved as "${savedEmail.name}"` : undefined,
  );
  plan.email.attachments.forEach((attachment, n) => {
    const saved = progress.savedAttachments[n];
    step(
      `attachment-${n}`,
      `Save the attachment "${attachment.name}"`,
      Boolean(saved),
      saved && saved.name !== attachment.name ? `saved as "${saved.name}"` : undefined,
    );
  });
  step('record', "List the email on the case's Emails tab", progress.emailRecorded);

  const complete = steps.every((s) => s.status === 'done');
  const nothingDone = folderPath === null;
  return { steps, complete, nothingDone, byHand: complete || nothingDone ? [] : byHand(plan, progress) };
}

function byHand(plan: IntakePlan, progress: IntakeProgress): string[] {
  const lines: string[] = [];
  const folderPath = progress.folderPath!;
  if (progress.caseId === null) {
    lines.push(
      `${progress.folderCreated ? 'The case folder was created' : 'The folder is linked'} but the case was not. To finish by hand, choose New case, pick "Link an existing folder" and choose "${folderPath}". Then drag the email and its attachments from Outlook onto the new case's Files tab.`,
    );
    if (plan.client.kind === 'new' && progress.clientContactId !== undefined) {
      lines.push(`${plan.client.name} was added as a client, so choose them as the client of the new case.`);
    }
    return lines;
  }
  if (plan.client.kind === 'new' && !(progress.clientContactId !== undefined && progress.caseHasClient)) {
    lines.push(
      progress.clientContactId === undefined
        ? `The client was not added. Add ${plan.client.name} as a contact, then choose them as the case's client.`
        : `${plan.client.name} was added as a contact but not set as the case's client. Choose them as the client on the case.`,
    );
  }
  const unsaved = [
    ...(progress.savedEmail === null ? ['the email'] : []),
    ...plan.email.attachments.filter((_, n) => !progress.savedAttachments[n]).map((a) => `"${a.name}"`),
  ];
  if (unsaved.length > 0) {
    lines.push(
      `Not saved into the case folder: ${unsaved.join(', ')}. Drag ${unsaved.length === 1 ? 'it' : 'them'} from Outlook onto the case's Files tab.`,
    );
  }
  if (progress.savedEmail !== null && !progress.emailRecorded) {
    lines.push(
      `The email is safe in the case folder as "${progress.savedEmail.name}" but is not listed on the case's Emails tab. Nothing is lost; "Try again" lists it.`,
    );
  }
  return lines;
}
