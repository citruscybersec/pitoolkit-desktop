// The two folder choices Settings offers, each as one row: where new case
// folders go (under Defaults) and where backups go (under Backup). The
// first-start guide shows the same rows. Each applies the rule about the
// app's own folders (`appFolderRefusal`) and says why a folder is refused.

import { useEffect, useState, type ReactNode, type Ref } from 'react';

import { errorMessage } from '../../lib/errors';
import { pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { Button, Callout } from '../../ui';
import { pickCaseFolderLocation, saveBackupFolder } from './repo';

/** Why `folder` cannot be used, read afresh when it changes; `null` for an acceptable or empty folder. */
function useRefusal(folder: string): string | null {
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void appFolderRefusal(folder).then((refused) => {
      if (!cancelled) setRefusal(refused);
    });
    return () => {
      cancelled = true;
    };
  }, [folder]);
  return refusal;
}

/**
 * "New case folders go in": the folder shown, Choose or Change, and Clear.
 * A folder refused by the rule is not passed to `onChange`. What happens to
 * the choice is the caller's: Defaults keeps it until Save defaults; the
 * guide saves it at once with `saveCaseFolderLocation`.
 */
export function CaseFolderLocationRow({
  folder,
  onChange,
  emptyText = 'Not set. You choose one for each new case.',
  hint,
  busy = false,
  rowRef,
  buttonRef,
}: {
  folder: string;
  onChange: (folder: string) => void;
  emptyText?: string;
  /** One line under the label. */
  hint?: ReactNode;
  busy?: boolean;
  /** The row, to bring it into view. */
  rowRef?: Ref<HTMLDivElement>;
  /** The Choose or Change button, to put the keyboard on it. */
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  // A location saved before such folders were refused is still shown, with the reason.
  const savedRefusal = useRefusal(folder);
  /** Why the folder just chosen was not taken, or why the picker did not open. */
  const [problem, setProblem] = useState<string | null>(null);

  async function choose() {
    setProblem(null);
    try {
      const picked = await pickCaseFolderLocation(folder);
      if (picked === null) return;
      if ('refused' in picked) {
        setProblem(picked.refused);
        return;
      }
      onChange(picked.folder);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  const shownProblem = problem ?? savedRefusal;
  return (
    <>
      <div className="settings-folder" ref={rowRef}>
        <div>
          <span className="caps">New case folders go in</span>
          {hint !== undefined && <p className="hint">{hint}</p>}
          <p className={folder ? 'path' : 'muted'}>{folder || emptyText}</p>
        </div>
        <div className="actions">
          <Button ref={buttonRef} onClick={() => void choose()} busy={busy} busyLabel="Saving…">
            {folder ? 'Change folder…' : 'Choose folder…'}
          </Button>
          {folder !== '' && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setProblem(null);
                onChange('');
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </div>
      {shownProblem !== null && (
        <Callout tone="warning">
          <p>{shownProblem}</p>
        </Callout>
      )}
    </>
  );
}

/**
 * "Backup folder": the folder shown and Choose or Change. A chosen folder is
 * saved at once (`saveBackupFolder`, which refuses the app's own folders);
 * then `onSaved` runs, so the caller reads the setting again.
 */
export function BackupFolderRow({
  folder,
  onSaved,
  label = 'Backup folder',
  hint,
}: {
  folder: string;
  onSaved: () => unknown;
  label?: string;
  /** One line under the label. */
  hint?: ReactNode;
}) {
  const refusal = useRefusal(folder);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function choose() {
    setProblem(null);
    setSaving(true);
    try {
      const chosen = await pickFolder('Choose where backups are kept', folder || undefined);
      if (chosen === null) return;
      await saveBackupFolder(chosen);
      await onSaved();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="settings-folder">
        <div>
          <span className="caps">{label}</span>
          {hint !== undefined && <p className="hint">{hint}</p>}
          <p className={folder ? 'path' : 'muted'}>{folder || 'Not set'}</p>
        </div>
        <Button onClick={() => void choose()} busy={saving} busyLabel="Saving…">
          {folder ? 'Change folder…' : 'Choose folder…'}
        </Button>
      </div>
      {refusal !== null && (
        <Callout tone="warning">
          <p>Backups made here are not safe. {refusal}</p>
        </Callout>
      )}
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
    </>
  );
}
