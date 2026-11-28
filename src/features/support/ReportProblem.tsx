// "Report a problem…": the support file first, then an email.
//
// The PI reads the support file and saves it, exactly as with "Save a
// support file…". Then PIToolkit asks Windows to open their email program
// with a new message to the support address, which names the file to attach.
// An email program cannot be handed an attachment from here, so the PI
// attaches the file themselves; the address and the file's location are on
// screen, ready to copy, in case no email program opens.

import { useState } from 'react';

import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { openFolder, pickFolder, saveDroppedFile, type SavedFile } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { log } from '../../lib/log';
import { openProblemReportEmail, SUPPORT_EMAIL, type EmailOutcome } from '../../lib/problemReport';
import { Button, Callout, Dialog } from '../../ui';
import { CopyText } from '../updates-app';
import { buildSupportText, gatherSupportFacts, supportFileName, type SupportFacts } from './report';

export interface ReportProblemButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost';
  /**
   * What goes in the support file. The start-up screens pass one that does
   * not open the database (`gatherWithoutDatabase` in the datasafety feature).
   */
  gather?: (now: Date) => Promise<SupportFacts>;
  /** One sentence saying what the support file holds, when `gather` is not the usual one. */
  holds?: string;
}

const USUAL_HOLDS =
  'It has the app’s versions, which settings are filled in, which drive your folders are on and whether they can be reached, how many records of each kind there are, and the recent log.';

export function ReportProblemButton({ variant = 'secondary', gather = gatherSupportFacts, holds = USUAL_HOLDS }: ReportProblemButtonProps) {
  const [gathering, setGathering] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [madeAt, setMadeAt] = useState<Date>(new Date());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ file: SavedFile; folder: string } | null>(null);
  const [emailing, setEmailing] = useState(false);
  const [emailed, setEmailed] = useState<EmailOutcome | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function prepare() {
    setGathering(true);
    setProblem(null);
    setSaved(null);
    setEmailed(null);
    const now = new Date();
    log.info('Problem report started: support file prepared for reading');
    try {
      setText(buildSupportText(await gather(now)));
      setMadeAt(now);
    } catch (error) {
      setProblem(`The support file could not be prepared. ${errorMessage(error)}`);
    } finally {
      setGathering(false);
    }
  }

  async function save() {
    if (text === null) return;
    setProblem(null);
    setSaving(true);
    try {
      const folder = await pickFolder('Choose where to save the support file');
      if (folder === null) return;
      const refused = await appFolderRefusal(folder);
      if (refused) {
        setProblem(`The support file was not saved. ${refused}`);
        return;
      }
      const file = await saveDroppedFile(folder, supportFileName(madeAt), new TextEncoder().encode(text));
      setSaved({ file, folder });
    } catch (error) {
      setProblem(`The support file was not saved. ${errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  }

  async function email() {
    if (!saved) return;
    setProblem(null);
    setEmailing(true);
    try {
      setEmailed(await openProblemReportEmail(saved.file.name));
    } catch (error) {
      setProblem(`Your email program could not be opened. ${errorMessage(error)} Write to the address below instead, and attach the support file.`);
    } finally {
      setEmailing(false);
    }
  }

  async function showFolder() {
    if (!saved) return;
    setProblem(null);
    try {
      await openFolder(saved.folder);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  const close = () => {
    if (saving || emailing) return;
    setText(null);
    setSaved(null);
    setEmailed(null);
    setProblem(null);
  };

  return (
    <>
      <Button variant={variant} onClick={() => void prepare()} busy={gathering} busyLabel="Preparing…">
        Report a problem…
      </Button>
      {problem !== null && text === null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <Dialog
        open={text !== null}
        onClose={close}
        title="Report a problem"
        size="large"
        footer={
          saved ? (
            <>
              <Button variant="primary" onClick={() => void email()} busy={emailing} busyLabel="Opening…">
                Open my email program
              </Button>
              <Button onClick={() => void showFolder()}>Open folder</Button>
              <Button variant="ghost" onClick={close} disabled={emailing}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button variant="primary" onClick={() => void save()} busy={saving} busyLabel="Saving…">
                Choose a folder and save…
              </Button>
              <Button variant="ghost" onClick={close} disabled={saving}>
                Cancel
              </Button>
            </>
          )
        }
      >
        {!saved ? (
          <>
            <p>
              <strong>Step 1 of 2: save a support file.</strong> Problems are reported by email to{' '}
              <span className="path">{SUPPORT_EMAIL}</span>, with a support file that you attach. Below is everything the
              support file holds: read it first. {holds} It does not have case titles, names, notes, amounts, file or
              folder names, or anything else you typed.
            </p>
            {text !== null && (
              <pre className="support-text" tabIndex={0} aria-label="The text of the support file">
                {text}
              </pre>
            )}
          </>
        ) : (
          <>
            <Callout>
              <p>
                {insideApp ? (
                  <>
                    Saved as <span className="path">{saved.file.name}</span> in the folder you chose.
                  </>
                ) : (
                  <>
                    Preview mode cannot write a real file, so it was kept in memory only. In the installed app it is saved
                    as <span className="path">{saved.file.name}</span>.
                  </>
                )}
              </p>
            </Callout>
            <p>
              <strong>Step 2 of 2: send it by email.</strong> Choose Open my email program: PIToolkit starts a new message
              to {SUPPORT_EMAIL}. In it, say what you were doing when the problem happened. Do not include client names or
              case details.
            </p>
            <p>
              <strong>Attach the support file yourself</strong>, with your email program’s Attach button: PIToolkit cannot
              attach it for you.
            </p>
            <CopyText label="Send to" value={SUPPORT_EMAIL} />
            <CopyText label="The support file to attach" value={saved.file.path} hint="If no email program opens, write to the address above from any email account and attach this file." />
            {emailed === 'opened' && (
              <Callout>
                <p>
                  Your email program should now show a new message. If nothing opened, this computer may have no email
                  program set up: write to the address above from your usual email instead.
                </p>
              </Callout>
            )}
            {emailed === 'preview' && (
              <Callout>
                <p>Preview mode cannot open an email program. In the installed app this starts the message.</p>
              </Callout>
            )}
          </>
        )}
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
      </Dialog>
    </>
  );
}
