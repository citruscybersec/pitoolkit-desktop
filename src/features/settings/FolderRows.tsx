// The two folder choices Settings › Storage offers, each as one row: where
// new case folders go (under Case files) and where backups go (under Backup). The
// first-start guide shows the same rows. Each applies the rule about the
// app's own folders (`appFolderRefusal`) and says why a folder is refused.

import { useEffect, useState, type ReactNode } from 'react';

import { errorMessage } from '../../lib/errors';
import { pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { Button, Callout } from '../../ui';
import { documentsFolder, prepareStandardFolder, STANDARD_FOLDER_WORDS } from '../storage/standardFolder';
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
 * A folder refused by the rule is not passed to `onChange`, and the caller
 * saves what is (Settings › Storage and the set-up guide save it at once with
 * `saveCaseFolderLocation`). With `offerStandard`, while no folder is chosen
 * it also offers the standard folder, in the Case files dialog's words; that
 * folder is made when chosen and then passed to `onChange` like any other.
 */
export function CaseFolderLocationRow({
  folder,
  onChange,
  emptyText = 'Not set. You choose one for each new case.',
  label = 'New case folders go in',
  hint,
  busy = false,
  offerStandard = false,
}: {
  folder: string;
  onChange: (folder: string) => void;
  emptyText?: string;
  label?: string;
  /** One line under the label. */
  hint?: ReactNode;
  busy?: boolean;
  /** Offer the standard folder while none is chosen. */
  offerStandard?: boolean;
}) {
  // A location saved before such folders were refused is still shown, with the reason.
  const savedRefusal = useRefusal(folder);
  /** Why the folder just chosen was not taken, or why the picker did not open or the standard folder could not be made. */
  const [problem, setProblem] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  // `undefined` until known, `null` when Windows cannot say where it is.
  const documents = useDocumentsFolder(offerStandard && folder === '');
  const standard = offerStandard && folder === '' && typeof documents === 'string';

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

  async function chooseStandard() {
    setProblem(null);
    setMaking(true);
    try {
      const made = await prepareStandardFolder();
      if (made === null) setProblem(STANDARD_FOLDER_WORDS.noDocuments);
      else onChange(made.folder);
    } catch (error) {
      setProblem(`${errorMessage(error)} Choose another folder instead.`);
    } finally {
      setMaking(false);
    }
  }

  const shownProblem = problem ?? savedRefusal;
  return (
    <>
      <div className="settings-folder">
        <div>
          <span className="caps">{label}</span>
          {hint !== undefined && <p className="hint">{hint}</p>}
          <p className={folder ? 'path' : 'muted'}>{folder || emptyText}</p>
          {standard && <p className="hint">{STANDARD_FOLDER_WORDS.line}</p>}
        </div>
        <div className="actions">
          {standard && (
            <Button variant="primary" onClick={() => void chooseStandard()} disabled={busy} busy={making} busyLabel="Saving…">
              {STANDARD_FOLDER_WORDS.use}
            </Button>
          )}
          <Button onClick={() => void choose()} disabled={making} busy={busy} busyLabel="Saving…">
            {folder ? 'Change folder…' : standard ? STANDARD_FOLDER_WORDS.other : 'Choose folder…'}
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

/** The Documents folder while `wanted`: `undefined` until known, `null` when it cannot be found. */
function useDocumentsFolder(wanted: boolean): string | null | undefined {
  const [documents, setDocuments] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    void documentsFolder().then((found) => {
      if (current) setDocuments(found);
    });
    return () => {
      current = false;
    };
  }, [wanted]);
  return documents;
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
