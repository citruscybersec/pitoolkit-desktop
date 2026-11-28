// What a file screen shows when the case's own folder cannot be reached: one
// short line, "Try again", and "More" for the longer help. No banner: the
// rest of the screen keeps working.
//
// It checks nothing itself. The screen says when its case folder could not
// be read; "Try again" calls the screen back and also asks the sidebar's
// case-files watcher to check, so both catch up at once.

import { useState, type ReactNode } from 'react';

import { storage, type StorageWatcher } from '../lib/storage';
import { Button } from '../ui';

export interface FolderOfflineProps {
  /** The case folder, shown under More. */
  folder?: string;
  /** Reads the folder again. */
  onRetry: () => unknown;
  /** Under More, after the standard help: what this screen cannot do until the folder is back. */
  children?: ReactNode;
  /** More buttons beside "Try again". */
  actions?: ReactNode;
  /** Replaced in tests. */
  watcher?: StorageWatcher;
}

export function FolderOffline({ folder, onRetry, children, actions, watcher = storage }: FolderOfflineProps) {
  const [busy, setBusy] = useState(false);

  async function retry() {
    setBusy(true);
    try {
      await Promise.all([Promise.resolve(onRetry()), watcher.check()]);
    } catch {
      // The screen shows its own answer.
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="folder-offline" role="status" style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '0 0 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <p style={{ margin: 0, fontWeight: 500 }}>This case’s folder is not connected.</p>
        <div className="actions">
          <Button onClick={() => void retry()} busy={busy} busyLabel="Checking…">
            Try again
          </Button>
          {actions}
        </div>
      </div>
      <More>
        <p style={{ margin: '4px 0 0' }}>
          PIToolkit cannot reach {folder ? <span className="path">{folder}</span> : 'the case folder'}. If it is on a
          network drive, check that the drive is on and this computer is connected to the network, then choose Try again.
          Your records are safe, and everything here that is not a file still works.
        </p>
        {children}
      </More>
    </div>
  );
}

/**
 * Whether a message from listing or reading a folder says the folder cannot
 * be reached (an offline network drive, or a folder that is not there), as
 * src/lib/files.ts and the desktop word it.
 */
export function saysUnreachable(message: string): boolean {
  return /cannot be reached/i.test(message);
}

/** "More", a text link that shows the longer help. Private: a shared one is coming to src/ui. */
function More({ children }: { children: ReactNode }) {
  return (
    <details>
      <summary className="link" style={{ display: 'inline-block', fontSize: '0.8125rem' }}>
        More
      </summary>
      {children}
    </details>
  );
}
