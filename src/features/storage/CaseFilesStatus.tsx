// The sidebar row and its dialog. The dot only supports the words: the label
// always says the state.

import { useEffect, useState } from 'react';

import { storage, type StorageState, type StorageStatus, type StorageWatcher } from '../../lib/storage';
import { Button, ButtonLink, Dialog } from '../../ui';
import { storagePath } from '../settings/storageWords';
import { useStorageState } from './useStorageState';

/** Where the folder is chosen: Settings › Storage › Case files. */
export const STORAGE_SETTINGS_PATH = storagePath('case-files');

const LABELS: Record<StorageStatus, string> = {
  idle: 'Case files: checking…',
  unset: 'Case files: not set',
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
  const where = <span className="path">{state.folder}</span>;
  let body;
  switch (state.status) {
    case 'unset':
      body = (
        <p>
          No folder is chosen yet for new case folders. It is set the first time you create a case, or in Settings, under
          Storage.
        </p>
      );
      break;
    case 'idle':
    case 'checking':
      body = <p>PIToolkit is checking whether it can reach {where}, where new case folders are made.</p>;
      break;
    case 'connected':
      body = <p>PIToolkit can reach {where}, where new case folders are made.</p>;
      break;
    case 'disconnected':
      body = (
        <p>
          PIToolkit cannot reach {where}, where new case folders are made. Your records still work, but files there
          cannot be opened or added until it is back. If it is a network drive, check that the drive is on and this
          computer is on the network.
        </p>
      );
      break;
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="small"
      title="Case files"
      footer={
        <>
          {(state.status === 'disconnected' || state.status === 'checking') && (
            <Button
              variant="primary"
              onClick={() => void watcher.check()}
              busy={state.status === 'checking'}
              busyLabel="Checking…"
            >
              Try again
            </Button>
          )}
          <ButtonLink to={STORAGE_SETTINGS_PATH} onClick={onClose}>
            {state.status === 'unset' ? 'Choose in Settings' : 'Change in Settings'}
          </ButtonLink>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
