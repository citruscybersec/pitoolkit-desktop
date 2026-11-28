// The update row at the bottom of the sidebar, shown only when there is
// something to say, and the dialog it opens: the version and what changed,
// "Update now" and "Later", the download, that PIToolkit will close, install
// and reopen, or why the update did not install, with "Try again" and the
// address to get it by hand. The dialog never opens by itself.

import { Component, useEffect, useRef, useState, type ReactNode } from 'react';

import { insideApp } from '../../lib/env';
import { describeUnknownError, log } from '../../lib/log';
import { RELEASES_PAGE } from '../../lib/updates';
import { Button, Dialog } from '../../ui';
import { CopyText } from './CopyText';
import { canRetry, installFailureText, progressPercent, progressText } from './logic';
import { Notes } from './Notes';
import { statusRow, updates, useUpdateState, type UpdateState, type UpdateStore } from './store';

/** A fault in the row shows nothing rather than breaking the app. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    log.error('The update notice failed to display', { error: describeUnknownError(error) });
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function UpdateStatus({ store = updates, initiallyOpen = false }: { store?: UpdateStore; initiallyOpen?: boolean }) {
  return (
    <Quiet>
      <StatusBody store={store} initiallyOpen={initiallyOpen} />
    </Quiet>
  );
}

const hiddenOf = (state: UpdateState) =>
  (state.phase === 'available' || state.phase === 'ready' || state.phase === 'failed') && state.hidden;

function StatusBody({ store, initiallyOpen }: { store: UpdateStore; initiallyOpen: boolean }) {
  const state = useUpdateState(store);
  const [open, setOpen] = useState(initiallyOpen);

  // "Show the update" in Settings (after "Later") opens the dialog again.
  const wasHidden = useRef(hiddenOf(state));
  useEffect(() => {
    const hidden = hiddenOf(state);
    if (wasHidden.current && !hidden && state.phase !== 'downloading' && state.phase !== 'installing') setOpen(true);
    wasHidden.current = hidden;
  }, [state]);

  const row = statusRow(state);
  if (row === null) return null;
  // The percentage is left out of what is announced: it changes too often.
  const spoken = state.phase === 'downloading' ? 'Downloading update…' : row.label;

  return (
    <>
      <div className="sidebar-status-row" role="status">
        <button
          type="button"
          className="sidebar-status-button"
          aria-haspopup="dialog"
          aria-label={spoken}
          onClick={() => setOpen(true)}
        >
          <span className={`sidebar-dot sidebar-dot-${row.tone}`} aria-hidden="true" />
          <span>{row.label}</span>
        </button>
      </div>
      <UpdateDialog
        open={open}
        state={state}
        store={store}
        onClose={() => setOpen(false)}
        onLater={() => {
          setOpen(false);
          store.later();
        }}
      />
    </>
  );
}

function UpdateDialog({
  open,
  state,
  store,
  onClose,
  onLater,
}: {
  open: boolean;
  state: UpdateState;
  store: UpdateStore;
  onClose: () => void;
  onLater: () => void;
}) {
  if (state.phase !== 'available' && state.phase !== 'downloading' && state.phase !== 'ready' && state.phase !== 'installing' && state.phase !== 'failed') {
    return null;
  }
  const { update } = state;
  const later = (
    <Button variant="ghost" onClick={onLater}>
      Later
    </Button>
  );
  const close = (
    <Button variant="ghost" onClick={onClose}>
      Close
    </Button>
  );

  let title: string;
  let body: ReactNode;
  let footer: ReactNode;
  switch (state.phase) {
    case 'available':
      title = `PIToolkit ${update.version} is available`;
      body = (
        <>
          <p>
            You have version {update.currentVersion}. Your records and case files are kept: PIToolkit closes, installs
            the new version and opens again by itself.
          </p>
          <Notes markdown={update.notes} label={`What changed in version ${update.version}`} />
        </>
      );
      footer = (
        <>
          <Button variant="primary" onClick={() => void store.updateNow()}>
            Update now
          </Button>
          {later}
        </>
      );
      break;
    case 'downloading':
      title = `Downloading PIToolkit ${update.version}`;
      body = (
        <div className="appupdate-progress" role="status">
          <p>Downloading the update… {state.progress.downloaded > 0 ? progressText(state.progress) : ''}</p>
          <progress max={100} value={progressPercent(state.progress) ?? undefined} aria-label="Download progress" />
          <p className="hint">You can keep working. Nothing is installed until you say so.</p>
        </div>
      );
      footer = close;
      break;
    case 'ready':
      title = `PIToolkit ${update.version} is ready to install`;
      body = (
        <>
          <p>
            PIToolkit closes, installs version {update.version} and opens again by itself. Your records and case files
            are kept.
          </p>
          <p>Save anything you are typing first: unsaved text is lost when PIToolkit closes.</p>
        </>
      );
      footer = (
        <>
          <Button variant="primary" onClick={() => void store.installNow()}>
            Close PIToolkit and install
          </Button>
          {later}
        </>
      );
      break;
    case 'installing':
      title = `Installing PIToolkit ${update.version}`;
      body = (
        <div role="status">
          <p>
            PIToolkit is closing to install version {update.version} and opens again by itself. Your records and case
            files are kept.
          </p>
          {!insideApp && <p className="hint">Preview mode cannot install anything, so nothing more happens here.</p>}
        </div>
      );
      footer = close;
      break;
    case 'failed':
      title = `PIToolkit ${update.version} was not installed`;
      body = (
        <>
          <div role="alert" className="appupdate-failure">
            <p>{installFailureText(state.problem, state.message)}</p>
            <p>You are still using version {update.currentVersion}, with all your records.</p>
          </div>
          <CopyText
            label="To update by hand, download the setup file from this page and run it"
            value={RELEASES_PAGE}
            hint="Select the address and copy it (Ctrl+C), then paste it into your web browser."
          />
        </>
      );
      footer = (
        <>
          {canRetry(state.problem) && (
            <Button variant="primary" onClick={() => void store.updateNow()}>
              Try again
            </Button>
          )}
          {later}
        </>
      );
      break;
  }

  return (
    <Dialog open={open} onClose={onClose} title={title} footer={footer}>
      {body}
    </Dialog>
  );
}
