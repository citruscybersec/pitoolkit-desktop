// "Report a problem": the email to the support address.
//
// The shell builds the whole email (address, subject, body) from fixed text
// and the app's version, and hands it to Windows, which opens the PI's email
// program (`email_problem_report` and src-tauri/src/report.rs). The screens
// can only add the name of the support file just saved. An email cannot be
// given an attachment this way: the PI attaches the support file themselves.

import { invoke } from '@tauri-apps/api/core';

import addressFile from '../../src-tauri/support-email.txt?raw';
import { insideApp } from './env';
import { toError } from './errors';
import { describeError, log } from './log';

/** Where problem reports go. The one place it is set is src-tauri/support-email.txt, which the shell reads too. */
export const SUPPORT_EMAIL = addressFile.trim();

/** What happened when the email program was asked to open. */
export type EmailOutcome = 'opened' | 'preview';

/**
 * Asks Windows to open a new email to the support address. `supportFile` is
 * the name the support file was saved under (it is named in the email's
 * text). Throws if the email program could not be asked; even when this
 * resolves, Windows may have no email program set up, so the screen still
 * shows the address and the file's location.
 */
export async function openProblemReportEmail(supportFile: string | null): Promise<EmailOutcome> {
  if (!insideApp) {
    log.info('Problem report email: preview has no email program');
    return 'preview';
  }
  try {
    await invoke<void>('email_problem_report', { supportFile });
    return 'opened';
  } catch (error) {
    log.warn('Problem report email could not be opened', { error: describeError(error) });
    throw toError(error);
  }
}
