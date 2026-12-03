// The one-time notice after a change to protection, shown by the shell once
// the start-up check has passed and the records have opened, before the
// set-up guide and "What's new":
//  - protection was just turned on: say so, and offer to delete the kept
//    unprotected copy (only now, once the protected records are known to be
//    good) or keep it for now;
//  - protection was just turned off: say so;
//  - PIToolkit just started again with no records: say what was set aside
//    (the locked records, the PI's own unprotected records, only the key
//    file of a records file that was missing, or that and a copy) and where;
//  - turning on, turning off or restoring a protected backup did not happen
//    (it stopped part-way and was undone, or its copy was gone at this
//    start): say so, and what the records are now.
// Shown once per start; nothing at all on any other start.

import { useEffect, useState, type ReactNode } from 'react';

import { errorMessage } from '../../lib/errors';
import { deleteUnprotectedCopy, unprotectedCopy } from '../../lib/lock';
import { Button, ConfirmDialog, More } from '../../ui';
import { LockScreen } from './LockGate';
import { useLockStatus } from './useLockStatus';
import { WORDS } from './words';

const PREVIEW_LINE = 'Preview mode. Nothing here touches a real records file.';

/**
 * For the shell: the notice to show in place of the app, or `null`.
 * `recordsOpen`: the start-up check passed and the records opened.
 */
export function useLockNotice(recordsOpen: boolean): ReactNode {
  const status = useLockStatus();
  const [done, setDone] = useState(false);
  if (!recordsOpen || done || status === null || status.state === 'not-available') return null;
  const finish = () => setDone(true);
  switch (status.justSwitched) {
    case 'on':
      return status.state === 'unlocked' ? <NowProtected onContinue={finish} /> : null;
    case 'off':
      return status.state === 'off' ? (
        <Notice title={WORDS.after.offTitle} onContinue={finish}>
          <p>
            {WORDS.after.offLine}
            <More label="More about backups made with the password">{WORDS.after.offMore}</More>
          </p>
        </Notice>
      ) : null;
    case 'started-again':
      return status.state === 'off' ? (
        <Notice title={WORDS.after.setAsideTitle} onContinue={finish}>
          <p>{WORDS.after.setAsideLine}</p>
        </Notice>
      ) : null;
    case 'started-again-own':
      return status.state === 'off' ? (
        <Notice title={WORDS.after.setAsideOwnTitle} onContinue={finish}>
          <p>{WORDS.after.setAsideOwnLine}</p>
        </Notice>
      ) : null;
    case 'started-again-missing':
    case 'started-again-copy':
      return status.state === 'off' ? (
        <Notice title={WORDS.after.setAsideMissingTitle} onContinue={finish}>
          <p>{status.justSwitched === 'started-again-copy' ? WORDS.after.setAsideCopyLine : WORDS.after.setAsideMissingLine}</p>
        </Notice>
      ) : null;
    case 'started-again-copy-waiting':
      return status.state === 'off' ? (
        <Notice title={WORDS.after.setAsideMissingTitle} onContinue={finish}>
          <p>
            {WORDS.after.setAsideCopyWaitingLine}
            <More label="More about where the copy is">{WORDS.after.setAsideCopyWaitingMore}</More>
          </p>
        </Notice>
      ) : null;
    case 'on-undone':
      return status.state === 'off' ? (
        <Notice title={WORDS.after.onUndoneTitle} onContinue={finish}>
          <p>{WORDS.after.onUndoneLine}</p>
        </Notice>
      ) : null;
    case 'off-undone':
      return status.state === 'unlocked' ? (
        <Notice title={WORDS.after.offUndoneTitle} onContinue={finish}>
          <p>{WORDS.after.offUndoneLine}</p>
        </Notice>
      ) : null;
    case 'restore-undone':
      return status.state === 'off' || status.state === 'unlocked' ? (
        <Notice title={WORDS.after.restoreUndoneTitle} onContinue={finish}>
          <p>{WORDS.after.restoreUndoneLine}</p>
        </Notice>
      ) : null;
    default:
      return null;
  }
}

function Notice({ title, children, onContinue }: { title: string; children: ReactNode; onContinue: () => void }) {
  return (
    <LockScreen title={title} previewLine={PREVIEW_LINE}>
      {children}
      <div className="actions">
        <Button variant="primary" onClick={onContinue} autoFocus>
          {WORDS.after.continue}
        </Button>
      </div>
    </LockScreen>
  );
}

function NowProtected({ onContinue }: { onContinue: () => void }) {
  const [kept, setKept] = useState<boolean | null>(null);
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    unprotectedCopy()
      .then((copy) => {
        if (cancelled) return;
        setKept(copy.kept);
        setFileName(copy.fileName);
      })
      .catch(() => !cancelled && setKept(false));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <LockScreen title={WORDS.after.onTitle} previewLine={PREVIEW_LINE}>
      <p>{WORDS.after.onLine}</p>
      {kept === true && !deleted && (
        <>
          <p>
            {WORDS.after.copyLine}
            <More label="More about the unprotected copy">{WORDS.after.copyMore}</More>
          </p>
          <div className="actions">
            <Button onClick={() => setAsking(true)}>{WORDS.after.deleteNow}</Button>
            <Button onClick={onContinue}>{WORDS.after.keep}</Button>
          </div>
        </>
      )}
      {deleted && <p role="status">{WORDS.after.deleted}</p>}
      {kept !== null && (kept === false || deleted) && (
        <div className="actions">
          <Button variant="primary" onClick={onContinue} autoFocus>
            {WORDS.after.continue}
          </Button>
        </div>
      )}
      <DeleteCopyDialog open={asking} fileName={fileName} onClose={() => setAsking(false)} onDeleted={() => setDeleted(true)} />
    </LockScreen>
  );
}

/** Asks before deleting the unprotected copy, naming the file. Used here and in Settings. */
export function DeleteCopyDialog({
  open,
  fileName,
  onClose,
  onDeleted,
}: {
  open: boolean;
  fileName?: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      title={WORDS.deleteCopy.title}
      confirmLabel={WORDS.deleteCopy.confirm}
      destructive
      onConfirm={async () => {
        let result;
        try {
          result = await deleteUnprotectedCopy();
        } catch (error) {
          throw new Error(`The copy was not deleted. ${errorMessage(error)}`);
        }
        // The shell refuses until the protected records have opened.
        if (!result.ok) throw new Error(WORDS.deleteCopy.notYet);
        onDeleted();
      }}
      onClose={onClose}
    >
      <p>
        {WORDS.deleteCopy.body} <span className="path">{fileName ?? 'pitoolkit-before-encryption-….db'}</span>
      </p>
      <p>{WORDS.deleteCopy.others}</p>
    </ConfirmDialog>
  );
}
