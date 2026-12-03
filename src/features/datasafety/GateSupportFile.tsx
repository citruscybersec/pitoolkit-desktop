// "Save a support file…" for the start-up screens.
//
// The support feature's own button reads the settings and counts through the
// database. On a start-up screen nothing may open the database yet: opening
// it would make a new, empty one when the records are not in place (a restore
// that stopped part-way), or let the SQL plugin bring up to date a file the
// check could not read. So this one leaves every database part out ("not
// available") and holds the rest: versions, the start-up check and the log.

import { useState } from 'react';

import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { getStartupReport, openFolder, pickFolder, saveDroppedFile, type SavedFile } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { currentLockStatus, lockState } from '../../lib/lock';
import { log } from '../../lib/log';
import { Button, Callout, Dialog } from '../../ui';
import { ReportProblemButton } from '../support';
import { buildSupportText, supportFileName, type SupportFacts } from '../support/report';
import { operatingSystem, recentLog, webviewVersion } from '../support/system';

/** Everything the support file holds that can be read without opening the database. */
export async function gatherWithoutDatabase(now: Date = new Date()): Promise<SupportFacts> {
  const [system, webview, startup, recent] = await Promise.all([
    operatingSystem().catch(() => null),
    webviewVersion().catch(() => null),
    getStartupReport().then(
      (value) => ({ ok: true as const, value }),
      () => ({ ok: false as const }),
    ),
    recentLog(),
  ]);
  const notRead = { ok: false as const };
  return {
    madeAt: now,
    appVersion: __APP_VERSION__,
    system,
    webview,
    startup,
    lock: currentLockStatus() ?? (await lockState()),
    schema: notRead,
    settings: notRead,
    folders: notRead,
    caseFolders: notRead,
    records: notRead,
    lastBackupAt: notRead,
    log: recent,
  };
}

export function GateSupportFile() {
  const [gathering, setGathering] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [madeAt, setMadeAt] = useState<Date>(new Date());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ file: SavedFile; folder: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function prepare() {
    setGathering(true);
    setProblem(null);
    setSaved(null);
    const now = new Date();
    log.info('Support file prepared for reading, from a start-up screen');
    try {
      setText(buildSupportText(await gatherWithoutDatabase(now)));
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

  async function open() {
    if (!saved) return;
    setProblem(null);
    try {
      await openFolder(saved.folder);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  const close = () => {
    if (saving) return;
    setText(null);
    setSaved(null);
    setProblem(null);
  };

  return (
    <>
      <ReportProblemButton
        gather={gatherWithoutDatabase}
        holds="It has the app’s versions, what PIToolkit found when it checked your records file, and the recent log. Your records are not opened to make it, so the parts that come from them say “not available”."
      />
      <Button onClick={() => void prepare()} busy={gathering} busyLabel="Preparing the support file…">
        Save a support file…
      </Button>
      {problem !== null && text === null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <Dialog
        open={text !== null}
        onClose={close}
        title="Support file"
        size="large"
        footer={
          saved ? (
            <>
              <Button variant="primary" onClick={close}>
                Close
              </Button>
              <Button onClick={() => void open()}>Open folder</Button>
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
        <p>
          Below is everything the support file holds: read it before you send it. It has the app&rsquo;s versions, what
          PIToolkit found when it checked your records file, and the recent log. Your records are not opened, so the parts
          that come from them say &ldquo;not available&rdquo;. It has no case titles, names, notes, amounts, file or folder
          names, or anything else you typed.
        </p>
        <p className="hint">PIToolkit never sends this file anywhere: you choose where it is saved and who gets it.</p>
        {text !== null && (
          <pre className="datasafety-support-text" tabIndex={0} aria-label="The text of the support file">
            {text}
          </pre>
        )}
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        {saved && (
          <Callout>
            <p>
              {insideApp ? (
                <>
                  Saved as <span className="path">{saved.file.name}</span> in the folder you chose.
                </>
              ) : (
                <>
                  Preview mode cannot write a real file, so it was kept in memory only. In the installed app it is saved as{' '}
                  <span className="path">{saved.file.name}</span>.
                </>
              )}
            </p>
          </Callout>
        )}
      </Dialog>
    </>
  );
}
