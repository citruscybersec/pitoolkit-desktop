// Opening a file or folder from a case, with the messages that go with it:
// a confirmation before a web page, a plain refusal for a file that could
// run a program, and the reason when opening fails. Used by the Files,
// Emails, Evidence and Documents screens, so they all say the same thing.
//
// The desktop decides what may open (`decide_open` in crates/casefiles);
// this only shows its answer.

import { useState, type ReactNode } from 'react';

import { errorMessage } from '../lib/errors';
import { caseFilePath, openFile, openFolder } from '../lib/files';
import { Button, ConfirmDialog, Dialog } from '../ui';

type Shown =
  | { kind: 'askFirst'; path: string; name: string; folder: string }
  | { kind: 'refused'; name: string; folder: string; folderError?: string }
  | { kind: 'failed'; title: string; message: string; folder: string | null; folderError?: string };

/** The words shown when the app refuses to open a file. Exported for tests. */
export function refusedText(name: string): string {
  return `“${name}” is a kind of file that can run a program on your computer, so PIToolkit will not open it. The file stays in the case folder, unchanged. If you need it, open the folder and check where the file came from before you do anything with it.`;
}

/** The words shown before a web page opens. Exported for tests. */
export function webPageText(name: string): string {
  return `“${name}” will open in your web browser. If it came from someone else, be careful: a web page can pretend to be a sign-in page or ask you to download something. Do not type a password into it.`;
}

export interface CaseFileOpener {
  /** Opens `name` from the case folder `folder` in its usual program, or explains why not. */
  openCaseFile: (folder: string, name: string) => Promise<void>;
  /** Opens a folder in File Explorer, or explains why not. */
  openFolderAt: (path: string) => Promise<void>;
  /** The dialogs. Render it once, anywhere on the screen. */
  view: ReactNode;
}

export function useCaseFileOpener(): CaseFileOpener {
  const [shown, setShown] = useState<Shown | null>(null);

  async function openCaseFile(folder: string, name: string) {
    const path = caseFilePath(folder, name);
    try {
      const outcome = await openFile(path);
      if (outcome === 'askFirst') setShown({ kind: 'askFirst', path, name, folder });
      else if (outcome === 'refused') setShown({ kind: 'refused', name, folder });
      else setShown(null);
    } catch (error) {
      setShown({ kind: 'failed', title: 'The file could not be opened', message: errorMessage(error), folder });
    }
  }

  async function openFolderAt(path: string) {
    try {
      await openFolder(path);
    } catch (error) {
      setShown({ kind: 'failed', title: 'The folder could not be opened', message: errorMessage(error), folder: null });
    }
  }

  /** "Open folder" inside one of the dialogs: a failure is shown in the same dialog. */
  async function openFolderFromDialog(folder: string) {
    try {
      await openFolder(folder);
      setShown(null);
    } catch (error) {
      setShown((current) => (current && current.kind !== 'askFirst' ? { ...current, folderError: errorMessage(error) } : current));
    }
  }

  const close = () => setShown(null);
  const folderError = shown && shown.kind !== 'askFirst' && shown.folderError ? <p className="problem">{shown.folderError}</p> : null;

  const view = (
    <>
      <ConfirmDialog
        open={shown?.kind === 'askFirst'}
        title="Open this web page?"
        confirmLabel="Open in web browser"
        onConfirm={async () => {
          if (shown?.kind !== 'askFirst') return;
          await openFile(shown.path, { webPageConfirmed: true });
        }}
        onClose={close}
      >
        {shown?.kind === 'askFirst' && webPageText(shown.name)}
      </ConfirmDialog>
      <Dialog
        open={shown?.kind === 'refused' || shown?.kind === 'failed'}
        onClose={close}
        size="small"
        title={shown?.kind === 'failed' ? shown.title : 'PIToolkit will not open this file'}
        footer={
          <>
            {shown && shown.kind !== 'askFirst' && shown.folder !== null && (
              <Button onClick={() => void openFolderFromDialog(shown.folder as string)}>Open folder</Button>
            )}
            <Button variant="ghost" onClick={close}>
              Close
            </Button>
          </>
        }
      >
        {shown?.kind === 'refused' && <p>{refusedText(shown.name)}</p>}
        {shown?.kind === 'failed' && <p>{shown.message}</p>}
        {folderError}
      </Dialog>
    </>
  );

  return { openCaseFile, openFolderAt, view };
}
