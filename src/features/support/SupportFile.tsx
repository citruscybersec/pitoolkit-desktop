// "Save a support file…": gathers the support file, shows the PI every line
// of it, and only then asks for a folder and saves it there. Nothing is sent
// anywhere. Used in Settings › Support, on the error screen, and on the
// screen shown when the records cannot be opened; it works without the
// database.

import { useState } from 'react';

import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { openFolder, pickFolder, saveDroppedFile, type SavedFile } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { log } from '../../lib/log';
import { Button, Callout, Dialog, More } from '../../ui';
import { buildSupportText, gatherSupportFacts, supportFileName } from './report';

export interface SupportFileButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost';
}

export function SupportFileButton({ variant = 'secondary' }: SupportFileButtonProps) {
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
    log.info('Support file prepared for reading');
    try {
      setText(buildSupportText(await gatherSupportFacts(now)));
      setMadeAt(now);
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
      <Button variant={variant} onClick={() => void prepare()} busy={gathering} busyLabel="Preparing the support file…">
        Save a support file…
      </Button>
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
          Below is everything the support file holds: read it before you send it. It has no case titles, names, notes,
          amounts, file or folder names, or anything else you typed.
          <More label="More about what it holds">
            It has the app&rsquo;s versions, which settings are filled in, which drive your folders are on and whether they
            can be reached, how many records of each kind there are, and the recent log. The log keeps what the app did,
            never the values you typed.
          </More>
        </p>
        <p className="hint">PIToolkit never sends this file anywhere: you choose where it is saved and who gets it.</p>
        {text !== null && (
          <pre className="support-text" tabIndex={0} aria-label="The text of the support file">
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
