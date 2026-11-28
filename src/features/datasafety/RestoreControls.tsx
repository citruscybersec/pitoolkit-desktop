// Restoring from a backup: choose the file, see what it holds, confirm, and
// the app restarts to put it in place. Also the list of databases kept by
// earlier restores, each of which can be restored the same way.
//
// Nothing here opens or changes the records database. Checking a backup
// reads a copy of it; confirming copies it into the app's data folder; the
// swap itself happens at the next start, before the database is opened.

import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { Link } from '../../app/router';
import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import {
  cancelRestore,
  checkBackup,
  getPendingRestore,
  listKeptDatabases,
  openFolder,
  pickBackupFile,
  restartApp,
  stageRestore,
  type DatabaseInfo,
  type KeptDatabase,
} from '../../lib/files';
import { formatBytes, formatTimestamp } from '../../lib/format';
import { Button, Callout, Checkbox, Dialog, EmptyState, More, Table } from '../../ui';
import { MOVING_GUIDE_PATH } from './CaseFoldersSection';
import { versionInWords } from './startup';

/** `pitoolkit-before-restore-20261127-140507.db` → that local time in milliseconds, or 0. */
export function keptAtMs(fileName: string): number {
  const match = /^pitoolkit-(?:before-restore|before-encryption|locked)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?\.db$/.exec(fileName);
  if (!match) return 0;
  const [y, mo, d, h, mi, s] = match.slice(1).map(Number);
  return new Date(y, mo - 1, d, h, mi, s).getTime();
}

/** What a kept file is, in words, rather than its file name (which is behind "Open folder"). */
export function keptKindLabel(file: KeptDatabase): string {
  switch (file.kind) {
    case 'beforeProtection':
      return 'Unprotected copy from before the password';
    case 'setAside':
      return 'Locked records, set aside';
    default:
      return file.encrypted ? 'Records before a restore (protected)' : 'Records before a restore';
  }
}

/** How long to wait for the restart before saying it did not happen. */
export const RESTART_WAIT_MS = 10_000;

/** "Restore from a backup…": choose a file, check it, then confirm. `aside` sits beside the button. */
export function RestoreFromBackup({ onStaged, aside }: { onStaged?: () => void; aside?: ReactNode } = {}) {
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [info, setInfo] = useState<DatabaseInfo | null>(null);

  async function choose() {
    setProblem(null);
    try {
      const path = await pickBackupFile('Choose the backup to restore');
      if (path === null) return;
      setChecking(true);
      setInfo(await checkBackup(path));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="datasafety-restore">
      <div className="actions">
        <Button onClick={() => void choose()} busy={checking} busyLabel="Checking the backup…">
          Restore from a backup…
        </Button>
        {aside}
      </div>
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <ConfirmRestoreDialog info={info} onClose={() => setInfo(null)} onStaged={onStaged} />
    </div>
  );
}

/** What a backup holds, and the deliberate confirmation before it replaces everything. */
export function ConfirmRestoreDialog({
  info,
  onClose,
  onStaged,
}: {
  info: DatabaseInfo | null;
  onClose: () => void;
  /** Called once the backup is waiting for the next start. */
  onStaged?: () => void;
}) {
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  /** The backup is waiting, but the app did not restart. */
  const [notRestarted, setNotRestarted] = useState(false);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    setUnderstood(false);
    setProblem(null);
    setNotRestarted(false);
    setCancelled(false);
    if (info === null) return;
    let cancelled = false;
    listKeptDatabases()
      .then((kept) => {
        if (!cancelled) setFolder(kept.folder);
      })
      .catch(() => {
        // Only used to say where the kept file goes; the restore works without it.
      });
    return () => {
      cancelled = true;
    };
  }, [info]);

  // The restart is asked for; if the window is still here a while later, it did not happen.
  useEffect(() => {
    if (!busy || notRestarted) return;
    const timer = setTimeout(() => setNotRestarted(true), RESTART_WAIT_MS);
    return () => clearTimeout(timer);
  }, [busy, notRestarted]);

  async function restore() {
    if (!info || !understood) return;
    setProblem(null);
    setBusy(true);
    try {
      await stageRestore(info.path);
    } catch (error) {
      setProblem(errorMessage(error));
      setBusy(false);
      return;
    }
    onStaged?.();
    try {
      await restartApp();
    } catch {
      setNotRestarted(true);
    }
  }

  async function restartAgain() {
    setProblem(null);
    setNotRestarted(false);
    try {
      await restartApp();
    } catch (error) {
      setProblem(errorMessage(error));
      setNotRestarted(true);
    }
  }

  async function cancelIt() {
    setProblem(null);
    try {
      await cancelRestore();
      setCancelled(true);
      setNotRestarted(false);
      setBusy(false);
      onStaged?.();
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  const close = () => {
    if (notRestarted || cancelled || !busy) {
      setBusy(false);
      onClose();
    }
  };

  if (info !== null && (notRestarted || cancelled)) {
    return (
      <Dialog
        open
        onClose={close}
        title={cancelled ? 'The restore was cancelled' : 'PIToolkit did not restart'}
        footer={
          cancelled ? (
            <Button variant="primary" onClick={close}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="primary" onClick={() => void restartAgain()}>
                Try restarting again
              </Button>
              <Button onClick={() => void cancelIt()}>Cancel the restore</Button>
              <Button variant="ghost" onClick={close}>
                Close
              </Button>
            </>
          )
        }
      >
        {cancelled ? (
          <p>Nothing was replaced. Your records are as they were, and the backup file has not been changed.</p>
        ) : (
          <>
            <p>
              The backup is ready to restore, but PIToolkit could not close and open again by itself. Nothing has been
              replaced yet: your records are as they were.
            </p>
            <p>
              <strong>The restore will happen the next time PIToolkit starts.</strong> To do it now, close PIToolkit and
              open it again. Anything you add or change before then will be replaced too, and kept with your other records
              in the file named <span className="path">pitoolkit-before-restore-</span>
              <em>date-and-time</em>
              <span className="path">.db</span>.
            </p>
            <p>If you do not want the restore after all, cancel it. The backup file is not changed either way.</p>
          </>
        )}
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={info !== null}
      onClose={close}
      title="Restore this backup?"
      size="large"
      footer={
        <>
          <Button variant="danger" onClick={() => void restore()} disabled={!understood} busy={busy} busyLabel="Restarting…">
            Replace my records and restart
          </Button>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
        </>
      }
    >
      {info && (
        <>
          <dl className="datasafety-facts">
            <div>
              <dt className="caps">Backup file</dt>
              <dd>
                <span className="path">{info.path}</span>
              </dd>
            </div>
            <div>
              <dt className="caps">Saved</dt>
              <dd>{formatTimestamp(info.modifiedMs) || 'Unknown'}</dd>
            </div>
            <div>
              <dt className="caps">Version</dt>
              <dd>{versionInWords(info.schemaVersion, info.appSchemaVersion)}</dd>
            </div>
            <div>
              <dt className="caps">It holds</dt>
              <dd>
                {plural(info.cases, 'case')}, {plural(info.contacts, 'contact')} and {plural(info.invoices, 'invoice')}
              </dd>
            </div>
          </dl>
          <Callout tone="warning">
            <p>
              <strong>Everything now in PIToolkit will be replaced by what is in this backup.</strong> Anything you added or
              changed since the backup was made will no longer show in PIToolkit.
            </p>
          </Callout>
          <ul className="datasafety-list">
            <li>
              The records now in PIToolkit are not deleted. They are kept in a file named{' '}
              <span className="path">pitoolkit-before-restore-</span>
              <em>date-and-time</em>
              <span className="path">.db</span>
              {folder ? (
                <>
                  {' '}
                  in <span className="path">{folder}</span>
                </>
              ) : null}
              , and can be restored from Settings if you change your mind.
            </li>
            <li>Case folders and the files in them are not touched.</li>
            <li>The backup file itself is not changed.</li>
            <li>PIToolkit closes and opens again to make the change.</li>
          </ul>
          {!insideApp && (
            <p className="hint">Preview mode: this is sample information, and restoring is only available in the installed app.</p>
          )}
          <Checkbox
            label="I understand that everything now in PIToolkit will be replaced by this backup"
            checked={understood}
            onChange={setUnderstood}
            disabled={busy}
          />
          {problem !== null && (
            <Callout tone="warning">
              <p>{problem}</p>
            </Callout>
          )}
        </>
      )}
    </Dialog>
  );
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** The databases kept by earlier restores, each with "Restore this". */
export function KeptDatabases({ onStaged }: { onStaged?: () => void } = {}) {
  const [kept, setKept] = useState<{ folder: string; files: KeptDatabase[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [info, setInfo] = useState<DatabaseInfo | null>(null);

  const load = useCallback(async () => {
    try {
      setKept(await listKeptDatabases());
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function restoreThis(file: KeptDatabase) {
    setProblem(null);
    setChecking(file.path);
    try {
      setInfo(await checkBackup(file.path));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setChecking(null);
    }
  }

  async function open() {
    if (!kept) return;
    setProblem(null);
    try {
      await openFolder(kept.folder);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  return (
    <div className="datasafety-kept">
      <h3>Kept before a restore</h3>
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The list of kept records could not be read. {loadError}</p>
        </Callout>
      )}
      {kept !== null && kept.files.length === 0 && (
        <EmptyState title="Nothing kept yet">
          When you restore a backup, the records it replaces are kept here, so the restore can be undone.
        </EmptyState>
      )}
      {kept !== null && kept.files.length > 0 && (
        <Table
          caption="Records kept before a restore"
          rows={kept.files}
          rowKey={(file) => file.path}
          columns={[
            {
              key: 'when',
              header: 'Kept',
              render: (file) => formatTimestamp(keptAtMs(file.fileName)) || file.fileName,
            },
            { key: 'kind', header: 'What it is', render: (file) => keptKindLabel(file) },
            { key: 'size', header: 'Size', numeric: true, render: (file) => formatBytes(file.size) },
            {
              key: 'action',
              header: <span className="visually-hidden">Action</span>,
              render: (file) => (
                <Button
                  onClick={() => void restoreThis(file)}
                  busy={checking === file.path}
                  busyLabel="Checking…"
                  disabled={checking !== null}
                >
                  Restore this
                </Button>
              ),
            },
          ]}
        />
      )}
      {kept !== null && (
        <div className="datasafety-folder">
          <p className="hint">
            PIToolkit never deletes these files.
            <More label="More about kept files">
              They are in <span className="path">{kept.folder}</span>. Delete old ones in File Explorer when you are sure
              you no longer need them.
            </More>
          </p>
          <Button variant="ghost" onClick={() => void open()}>
            Open folder
          </Button>
        </div>
      )}
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <ConfirmRestoreDialog info={info} onClose={() => setInfo(null)} onStaged={onStaged} />
    </div>
  );
}

/**
 * A restore waiting for the next start: what it will do, and the ways to
 * make it happen now or give it up. Shown whenever one is waiting.
 */
export function PendingRestore({ refreshKey }: { refreshKey?: unknown }) {
  const [backup, setBackup] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<'restart' | 'cancel' | null>(null);

  const load = useCallback(async () => {
    try {
      setBackup(await getPendingRestore());
    } catch {
      // Only a reminder; the restore itself does not depend on it.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function run(which: 'restart' | 'cancel') {
    setProblem(null);
    setBusy(which);
    try {
      if (which === 'restart') {
        await restartApp();
      } else {
        await cancelRestore();
        await load();
      }
    } catch (error) {
      setProblem(
        which === 'restart'
          ? `PIToolkit could not close and open again by itself. Close it and open it again to restore now. ${errorMessage(error)}`
          : errorMessage(error),
      );
    } finally {
      setBusy(null);
    }
  }

  if (backup === null) return null;
  return (
    <div className="datasafety-pending">
      <Callout tone="warning">
        <p>
          <strong>A restore is waiting.</strong> The next time PIToolkit starts, your records will be replaced by the
          backup <span className="path">{backup}</span>.
          <More>
            The records it replaces are kept in a file, as with any restore. Restart to do it now, or cancel it if you do
            not want it.
          </More>
        </p>
      </Callout>
      <div className="actions">
        <Button onClick={() => void run('restart')} busy={busy === 'restart'} busyLabel="Restarting…" disabled={busy !== null}>
          Restart and restore now
        </Button>
        <Button variant="ghost" onClick={() => void run('cancel')} busy={busy === 'cancel'} busyLabel="Cancelling…" disabled={busy !== null}>
          Cancel the restore
        </Button>
      </div>
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
    </div>
  );
}

/** Everything about restoring, for the Backup section of Settings. */
export function RestoreControls() {
  const [staged, setStaged] = useState(0);
  const onStaged = useCallback(() => setStaged((n) => n + 1), []);
  return (
    <>
      <div className="datasafety-restore-intro">
        <h3>Restore</h3>
        <p>
          Restoring replaces all your records with the ones in a backup.
          <More label="More about restoring">Use it on a new computer, or to go back to an earlier copy.</More>
        </p>
      </div>
      <PendingRestore refreshKey={staged} />
      <RestoreFromBackup
        onStaged={onStaged}
        aside={
          <Link to={MOVING_GUIDE_PATH} className="link">
            Moving to a new computer?
          </Link>
        }
      />
      <KeptDatabases onStaged={onStaged} />
    </>
  );
}
