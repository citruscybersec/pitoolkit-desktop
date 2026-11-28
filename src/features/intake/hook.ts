// After a file is saved into a case folder (a drop on the Files tab): if it
// is an email, read it and list it on the case's Emails tab.

import type { CaseFileSavedContext } from '../../shared/feature';
import { recordCaseEmail } from './repo';

// Files that email intake is saving and records itself, as the intake email.
const intakeFiles = new Set<string>();
const key = (caseId: number, fileName: string) => `${caseId}\n${fileName.toLowerCase()}`;

/** Tells the hook that intake records this file itself. */
export function markIntakeFile(caseId: number, fileName: string): void {
  intakeFiles.add(key(caseId, fileName));
}

/**
 * Records a saved `.msg` or `.eml` in `case_emails` (not as the intake
 * email). If it cannot be read, it is recorded with its file name as the
 * subject. Never throws: a failure is logged, and the file stays saved.
 */
export async function onCaseFileSaved(ctx: CaseFileSavedContext): Promise<void> {
  try {
    const fileName = ctx.file.name;
    if (!/\.(msg|eml)$/i.test(fileName)) return;
    if (intakeFiles.has(key(ctx.caseId, fileName))) return;

    let details: { subject: string; senderName: string; senderEmail: string; sentAt: string | null };
    try {
      // Loaded on first use, so the email readers are not part of starting the app.
      const { parseEmail } = await import('./parse');
      details = await parseEmail(ctx.bytes, fileName);
    } catch (error) {
      console.warn(`"${fileName}" was saved but could not be read as an email:`, error);
      details = { subject: fileName, senderName: '', senderEmail: '', sentAt: null };
    }
    await recordCaseEmail({ caseId: ctx.caseId, fileName, ...details });
  } catch (error) {
    console.error('A saved email could not be listed on the case:', error);
  }
}
