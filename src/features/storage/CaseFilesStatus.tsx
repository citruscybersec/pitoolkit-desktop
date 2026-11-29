// The sidebar row and its dialog. The dot only supports the words: the label
// always says the state. The dialog says what the folder is and lets the PI
// choose or change it there, with the same picker and saving as Settings.

import { useEffect, useRef, useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { locationOf, log } from '../../lib/log';
import { storage, type StorageState, type StorageStatus, type StorageWatcher } from '../../lib/storage';
import { Button, Callout, Dialog, More } from '../../ui';
import { pickCaseFolderLocation, saveCaseFolderLocation } from '../settings';
import { useStorageState } from './useStorageState';

/** Where the folder is chosen in Settings. Settings brings the folder row into view and focuses its button. */
export const STORAGE_SETTINGS_PATH = '/settings?section=defaults';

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
  const [saving, setSaving] = useState(false);
  const retryRef = useRef<HTMLButtonElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) setProblem(null);
  }, [open]);

  const { status, folder } = state;
  const checking = status === 'idle' || status === 'checking';
  const offerRetry = status === 'disconnected' || (status === 'checking' && folder !== null);
  const offerChoose = status === 'unset' || folder !== null;
  // The first focus goes to the main action: Try again when the folder cannot
  // be reached, otherwise Choose or Change (Try again is busy while checking).
  const mainRef = status === 'disconnected' ? retryRef : chooseRef;

  async function choose() {
    setProblem(null);
    try {
      const picked = await pickCaseFolderLocation(folder ?? '');
      if (picked === null) return;
      if ('refused' in picked) {
        setProblem(picked.refused);
        return;
      }
      setSaving(true);
      await saveCaseFolderLocation(picked.folder);
      log.info('Case files location chosen from the sidebar', { on: locationOf(picked.folder) ?? 'elsewhere' });
      // A new folder is checked by the watcher when the setting changes; the
      // same folder again changes nothing, so it is checked here.
      if (picked.folder.trim() === (folder ?? '').trim()) void watcher.check();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const where = <span className="path">{folder}</span>;
  let line;
  if (status === 'unset') {
    line = (
      <p>
        Choose the folder where PIToolkit makes a folder for each new case. A network drive or a synced folder is
        fine.
      </p>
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
      size="small"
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
          {offerChoose && (
            <Button
              ref={chooseRef}
              variant={offerRetry ? 'secondary' : 'primary'}
              onClick={() => void choose()}
              busy={saving}
              busyLabel="Saving…"
            >
              {folder === null ? 'Choose folder…' : 'Change folder…'}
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
            Settings, under Defaults
          </Link>
          .
        </p>
      )}
    </Dialog>
  );
}
