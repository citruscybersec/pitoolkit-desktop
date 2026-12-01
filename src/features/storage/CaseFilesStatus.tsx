// The sidebar row and its dialog. The dot only supports the words: the label
// always says the state. The dialog says what the folder is and lets the PI
// choose or change it there, with the same picker and saving as Settings.
// When none is chosen yet, it offers the standard folder ("PIToolkit Cases"
// in Documents) first, made only when the PI chooses it.

import { useEffect, useRef, useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { locationOf, log } from '../../lib/log';
import { storage, type StorageState, type StorageStatus, type StorageWatcher } from '../../lib/storage';
import { Button, Callout, Dialog, More } from '../../ui';
// From the files themselves, not the settings feature's index, which draws Storage and so imports this feature.
import { pickCaseFolderLocation, saveCaseFolderLocation } from '../settings/repo';
import { storagePath } from '../settings/storageWords';
import { documentsFolder, prepareStandardFolder, STANDARD_FOLDER_WORDS, standardFolderIn } from './standardFolder';
import { useStorageState } from './useStorageState';

/** Where the folder is chosen in Settings: Storage › Case files, brought into view with the keyboard on its heading. */
export const STORAGE_SETTINGS_PATH = storagePath('case-files');

const LABELS: Record<StorageStatus, string> = {
  idle: 'Case files: checking…',
  unset: 'Case files: choose a folder',
  checking: 'Case files: checking…',
  connected: 'Case files connected',
  disconnected: 'Case files not connected',
};

const DOTS: Record<StorageStatus, string> = {
  idle: 'grey',
  unset: 'grey',
  checking: 'grey',
  connected: 'green',
  disconnected: 'red',
};

/** The row's words for a state. */
export function caseFilesLabel(status: StorageStatus): string {
  return LABELS[status];
}

export function CaseFilesStatus({ watcher = storage }: { watcher?: StorageWatcher }) {
  const state = useStorageState(watcher);
  const [open, setOpen] = useState(false);

  // Mounted once the records are open; starting twice does nothing.
  useEffect(() => {
    watcher.start();
  }, [watcher]);

  const label = caseFilesLabel(state.status);
  return (
    <>
      {/* Announced politely when the state changes. */}
      <div className="sidebar-status-row" role="status">
        <button type="button" className="sidebar-status-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <span className={`sidebar-dot sidebar-dot-${DOTS[state.status]}`} aria-hidden="true" />
          <span>{label}</span>
        </button>
      </div>
      <CaseFilesDialog open={open} state={state} watcher={watcher} onClose={() => setOpen(false)} />
    </>
  );
}

function CaseFilesDialog({
  open,
  state,
  watcher,
  onClose,
}: {
  open: boolean;
  state: StorageState;
  watcher: StorageWatcher;
  onClose: () => void;
}) {
  /** Why the folder just chosen was not taken, or why the picker or the save failed. */
  const [problem, setProblem] = useState<string | null>(null);
  /** Which action is saving a folder, if any. */
  const [saving, setSaving] = useState<'standard' | 'choose' | null>(null);
  /** The Documents folder while no folder is chosen: `undefined` until known, `null` when it cannot be found. */
  const [documents, setDocuments] = useState<string | null | undefined>(undefined);
  const retryRef = useRef<HTMLButtonElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const standardRef = useRef<HTMLButtonElement>(null);

  const { status, folder } = state;

  useEffect(() => {
    if (open) setProblem(null);
  }, [open]);

  useEffect(() => {
    if (!open || status !== 'unset') return;
    let current = true;
    void documentsFolder().then((found) => {
      if (current) setDocuments(found);
    });
    return () => {
      current = false;
    };
  }, [open, status]);

  const checking = status === 'idle' || status === 'checking';
  const offerRetry = status === 'disconnected' || (status === 'checking' && folder !== null);
  const offerChoose = status === 'unset' || folder !== null;
  // Offered while no folder is chosen, unless the Documents folder cannot be found.
  const offerStandard = status === 'unset' && documents !== null;
  // The first focus goes to the main action: Try again when the folder cannot
  // be reached, Use the standard folder when none is chosen, otherwise Choose
  // or Change (Try again is busy while checking).
  const mainRef = status === 'disconnected' ? retryRef : offerStandard ? standardRef : chooseRef;

  /** Saves `chosen` as where new case folders go, as Settings would, and has it checked. */
  async function save(chosen: string, details: Record<string, unknown> = {}) {
    await saveCaseFolderLocation(chosen);
    log.info('Case files location chosen from the sidebar', { on: locationOf(chosen) ?? 'elsewhere', ...details });
    // A new folder is checked by the watcher when the setting changes; the
    // same folder again changes nothing, so it is checked here.
    if (chosen.trim() === (folder ?? '').trim()) void watcher.check();
  }

  async function chooseStandard() {
    setProblem(null);
    setSaving('standard');
    try {
      const made = await prepareStandardFolder();
      if (made === null) {
        setDocuments(null); // The line now says so, and Choose folder… is offered.
        return;
      }
      await save(made.folder, { standard: true, created: made.created });
    } catch (error) {
      setProblem(`${errorMessage(error)} Choose another folder instead.`);
    } finally {
      setSaving(null);
    }
  }

  async function choose() {
    setProblem(null);
    try {
      const picked = await pickCaseFolderLocation(folder ?? '');
      if (picked === null) return;
      if ('refused' in picked) {
        setProblem(picked.refused);
        return;
      }
      setSaving('choose');
      await save(picked.folder);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(null);
    }
  }

  const where = <span className="path">{folder}</span>;
  let line;
  if (status === 'unset') {
    line = (
      <>
        <p>
          Choose the folder where PIToolkit makes a folder for each new case. A network drive or a synced folder is
          fine.
        </p>
        {documents === null ? (
          <p>{STANDARD_FOLDER_WORDS.noDocuments}</p>
        ) : (
          <p>
            {STANDARD_FOLDER_WORDS.line}
            {documents !== undefined && (
              <More label="More about the standard folder">
                It will be <span className="path">{standardFolderIn(documents)}</span>. If it is already there, it is
                used as it is. You can change the folder later, here or in Settings, under Storage.
              </More>
            )}
          </p>
        )}
      </>
    );
  } else if (folder === null) {
    line = <p>PIToolkit is checking where case files are kept.</p>;
  } else if (checking) {
    line = <p>PIToolkit is checking whether it can reach {where}, where new case folders are made.</p>;
  } else if (status === 'connected') {
    line = <p>PIToolkit can reach {where}, where new case folders are made.</p>;
  } else {
    line = (
      <p>
        PIToolkit cannot reach {where}. Your records still work.
        <More label="More about a folder that cannot be reached">
          Files in it cannot be opened or added until it is back. If it is a network drive, check that the drive is on
          and this computer is on the network, then choose Try again.
        </More>
      </p>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      // Three buttons need the room when the standard folder is offered.
      size={offerStandard ? 'medium' : 'small'}
      title="Case files"
      initialFocus={mainRef}
      footer={
        <>
          {offerRetry && (
            <Button
              ref={retryRef}
              variant="primary"
              onClick={() => void watcher.check()}
              busy={status === 'checking'}
              busyLabel="Checking…"
            >
              Try again
            </Button>
          )}
          {offerStandard && (
            <Button
              ref={standardRef}
              variant="primary"
              onClick={() => void chooseStandard()}
              disabled={saving === 'choose'}
              busy={saving === 'standard'}
              busyLabel="Saving…"
            >
              {STANDARD_FOLDER_WORDS.use}
            </Button>
          )}
          {offerChoose && (
            <Button
              ref={chooseRef}
              variant={offerRetry || offerStandard ? 'secondary' : 'primary'}
              onClick={() => void choose()}
              disabled={saving === 'standard'}
              busy={saving === 'choose'}
              busyLabel="Saving…"
            >
              {folder !== null ? 'Change folder…' : offerStandard ? STANDARD_FOLDER_WORDS.other : 'Choose folder…'}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {line}
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      {folder !== null && (
        <p className="hint">
          Also in{' '}
          <Link to={STORAGE_SETTINGS_PATH} className="link" onClick={onClose}>
            Settings, under Storage
          </Link>
          .
        </p>
      )}
    </Dialog>
  );
}
