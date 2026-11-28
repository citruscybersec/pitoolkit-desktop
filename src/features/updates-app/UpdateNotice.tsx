// The notice above the screens when a newer version is available: calm, not
// a window that takes over. It says the version and what changed, and offers
// "Update now" and "Later". While updating it shows the download, then that
// the app will close, install and reopen. If the update does not install it
// says why, offers "Try again", and gives the address to get it by hand.

import { Component, type ReactNode } from 'react';

import { insideApp } from '../../lib/env';
import { describeUnknownError, log } from '../../lib/log';
import { RELEASES_PAGE } from '../../lib/updates';
import { Button } from '../../ui';
import { CopyText } from './CopyText';
import { canRetry, installFailureText, progressPercent, progressText } from './logic';
import { Notes } from './Notes';
import { noticeVisible, updates, useUpdateState, type UpdateStore } from './store';

/** A fault in the notice shows nothing rather than breaking the app. */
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

export function UpdateNotice({ store = updates }: { store?: UpdateStore }) {
  return (
    <Quiet>
      <NoticeBody store={store} />
    </Quiet>
  );
}

function NoticeBody({ store }: { store: UpdateStore }) {
  const state = useUpdateState(store);
  if (!noticeVisible(state)) return null;
  if (state.phase !== 'available' && state.phase !== 'downloading' && state.phase !== 'ready' && state.phase !== 'installing' && state.phase !== 'failed') {
    return null;
  }
  const { update } = state;
  const headingId = 'appupdate-notice-heading';

  return (
    <section className={`appupdate-notice${state.phase === 'failed' ? ' appupdate-notice-failed' : ''}`} aria-labelledby={headingId}>
      <h2 id={headingId}>
        {state.phase === 'failed' ? `PIToolkit ${update.version} was not installed` : `PIToolkit ${update.version} is available`}
      </h2>

      {state.phase === 'available' && (
        <>
          <p>
            You have version {update.currentVersion}. Here is what changed. Updating keeps your records and case files:
            PIToolkit closes, installs the new version and opens again by itself.
          </p>
          <Notes markdown={update.notes} label={`What changed in version ${update.version}`} />
          <div className="actions">
            <Button variant="primary" onClick={() => void store.updateNow()}>
              Update now
            </Button>
            <Button variant="ghost" onClick={() => store.later()}>
              Later
            </Button>
          </div>
        </>
      )}

      {state.phase === 'downloading' && (
        <div className="appupdate-progress" role="status">
          <p>
            Downloading the update… {state.progress.downloaded > 0 ? progressText(state.progress) : ''}
          </p>
          <progress
            max={100}
            value={progressPercent(state.progress) ?? undefined}
            aria-label="Download progress"
          />
          <p className="hint">You can keep working while it downloads. Nothing is installed until you say so.</p>
        </div>
      )}

      {state.phase === 'ready' && (
        <>
          <p>
            The update is downloaded and has passed PIToolkit’s safety check. To install it, PIToolkit closes, installs
            version {update.version} and opens again by itself, usually within a minute. Your records and case files are
            kept.
          </p>
          <p>Finish and save anything you are typing first: text that is not saved is lost when PIToolkit closes.</p>
          <div className="actions">
            <Button variant="primary" onClick={() => void store.installNow()}>
              Close PIToolkit and install
            </Button>
            <Button variant="ghost" onClick={() => store.later()}>
              Later
            </Button>
          </div>
        </>
      )}

      {state.phase === 'installing' && (
        <div role="status">
          <p>
            <strong>PIToolkit is closing to install version {update.version}.</strong> It opens again by itself when the
            installation is done, usually within a minute. Your records and case files are kept.
          </p>
          {!insideApp && (
            <p className="hint">Preview mode cannot install anything, so nothing more happens here.</p>
          )}
        </div>
      )}

      {state.phase === 'failed' && (
        <>
          <div role="alert" className="appupdate-failure">
            <p>{installFailureText(state.problem, state.message)}</p>
            <p>PIToolkit has not changed: you are still using version {update.currentVersion}, with all your records.</p>
          </div>
          <CopyText
            label="To update by hand, download the setup file from this page and run it"
            value={RELEASES_PAGE}
            hint="Select the address and copy it (Ctrl+C), then paste it into your web browser."
          />
          <div className="actions">
            {canRetry(state.problem) && (
              <Button variant="primary" onClick={() => void store.updateNow()}>
                Try again
              </Button>
            )}
            <Button variant="ghost" onClick={() => store.later()}>
              Later
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
