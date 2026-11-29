import { useCallback, useEffect, useState } from 'react';

import { runCaseFileSavedHooks } from '../../app/registry';
import { NEW_OUTLOOK_LINE, fromNewOutlook, saveDrop, type DropSnapshot } from '../../lib/drop';
import { errorMessage } from '../../lib/errors';
import { listCaseFilesDeep, type FileEntry } from '../../lib/files';
import { formatBytes } from '../../lib/format';
import { useCaseFileOpener } from '../../shared/CaseFileOpener';
import { FolderOffline, saysUnreachable } from '../../shared/FolderOffline';
import { Badge, Button, Callout, Checkbox, ConfirmDialog, Dialog, DropZone, More, Table } from '../../ui';
import { findMissingFiles, linkFiles, linkableFiles, listLinkedFiles, unlinkFile, type LinkResult } from './repo';

interface Props {
  evidenceId: number;
  caseId: number;
  folderPath: string;
  /** Called after the links change, so counts elsewhere can refresh. */
  onChanged?: () => void;
}

/** What to tell the PI about a linking attempt, or `null` if all went as asked. */
export function linkProblem(result: LinkResult): string | null {
  if (result.failed.length === 0) return null;
  const names = result.failed.map((entry) => `"${entry.name}"`).join(', ');
  return `These files are in the case folder but could not be linked to this item: ${names}. ${result.failed[0].message} Choose them from the case folder to try again.`;
}

/** The files linked to one evidence item, and the ways to link more. */
export function EvidenceFiles({ evidenceId, caseId, folderPath, onChanged }: Props) {
  const [linked, setLinked] = useState<string[] | null>(null);
  const [linkedError, setLinkedError] = useState<string | null>(null);
  const [listing, setListing] = useState<FileEntry[] | null>(null);
  // Part of the case folder was not looked at (very deep or very large), so a file not found may still be there.
  const [incomplete, setIncomplete] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const opener = useCaseFileOpener();

  const loadLinked = useCallback(async () => {
    try {
      setLinked(await listLinkedFiles(evidenceId));
      setLinkedError(null);
    } catch (error) {
      setLinkedError(errorMessage(error));
    }
  }, [evidenceId]);

  const loadFolder = useCallback(async () => {
    try {
      // Subfolders too: a linked file is recorded by its name from the case folder.
      const deep = await listCaseFilesDeep(folderPath);
      setListing(deep.files);
      setIncomplete(deep.incomplete);
      setFolderError(null);
    } catch (error) {
      setListing(null);
      setFolderError(errorMessage(error));
    }
  }, [folderPath]);

  useEffect(() => {
    void loadLinked();
  }, [loadLinked]);

  useEffect(() => {
    void loadFolder();
    const onFocus = () => void loadFolder();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadFolder]);

  const missing = linked !== null && listing !== null ? findMissingFiles(linked, listing) : new Set<string>();
  const available = listing !== null ? linkableFiles(linked ?? [], listing) : [];

  async function linkPicked() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await linkFiles(evidenceId, picked);
      const problem = linkProblem(result);
      setMessage(problem ? { tone: 'warning', text: problem } : null);
      setChoosing(false);
      setPicked([]);
    } catch (error) {
      setMessage({ tone: 'warning', text: `The files could not be linked. ${errorMessage(error)}` });
    } finally {
      setBusy(false);
      await loadLinked();
      onChanged?.();
    }
  }

  async function onDrop(snapshot: DropSnapshot) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const hookRuns: Promise<void>[] = [];
    try {
      const report = await saveDrop(folderPath, snapshot, (file, bytes) => {
        hookRuns.push(runCaseFileSavedHooks({ caseId, folderPath, file, bytes }));
      });
      // Link the name the folder gave each file, which differs from the dropped name if one already existed.
      const savedNames = report.files.flatMap((file) => (file.savedAs !== undefined ? [file.savedAs] : []));
      const notSaved = report.files.filter((file) => file.savedAs === undefined);
      const parts: string[] = [];
      let warn = false;
      if (report.files.length === 0) {
        parts.push(
          fromNewOutlook(report)
            ? `${NEW_OUTLOOK_LINE} Save it from Outlook into the case folder, then add it here.`
            : 'Nothing arrived as a file, so nothing was saved.',
        );
        warn = true;
      }
      if (savedNames.length > 0) {
        const result = await linkFiles(evidenceId, savedNames);
        const problem = linkProblem(result);
        if (problem) {
          parts.push(problem);
          warn = true;
        } else {
          parts.push(savedNames.length === 1 ? '1 file saved and linked.' : `${savedNames.length} files saved and linked.`);
        }
      }
      if (notSaved.length > 0) {
        warn = true;
        parts.push(`Not saved: ${notSaved.map((file) => `"${file.name}" (${file.error})`).join('; ')}.`);
      }
      setMessage({ tone: warn ? 'warning' : 'info', text: parts.join(' ') });
    } catch (error) {
      setMessage({ tone: 'warning', text: `The files could not be saved. ${errorMessage(error)}` });
    } finally {
      setBusy(false);
      await Promise.all([loadLinked(), loadFolder()]);
      onChanged?.();
    }
    await Promise.all(hookRuns);
  }

  async function confirmUnlink() {
    if (unlinking === null) return;
    await unlinkFile(evidenceId, unlinking);
    setMessage(null);
    await loadLinked();
    onChanged?.();
  }

  function togglePicked(name: string, on: boolean) {
    setPicked((current) => (on ? [...current, name] : current.filter((entry) => entry !== name)));
  }

  return (
    <div className="evidence-files">
      <div className="section-header">
        <h2>Files</h2>
        <div className="actions">
          <Button variant="ghost" onClick={() => void loadFolder()}>
            Refresh
          </Button>
          <Button onClick={() => setChoosing(true)} disabled={listing === null}>
            Choose from case folder…
          </Button>
        </div>
      </div>
      <p className="hint">
        Files stay in the case folder. Unlinking never deletes or moves a file.
      </p>

      {folderError !== null && saysUnreachable(folderError) && (
        <FolderOffline folder={folderPath} onRetry={loadFolder}>
          <p>Files cannot be added or checked until it is back. The item’s details are unaffected.</p>
        </FolderOffline>
      )}
      {folderError !== null && !saysUnreachable(folderError) && (
        <Callout tone="warning" action={<Button onClick={() => void loadFolder()}>Check again</Button>}>
          <p>
            The case folder could not be read, so files cannot be added or checked right now. The item’s details are
            unaffected. {folderError}
          </p>
        </Callout>
      )}
      {message !== null && (
        <Callout tone={message.tone}>
          <p>{message.text}</p>
        </Callout>
      )}
      {linkedError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void loadLinked()}>Try again</Button>}>
          <p>The linked files could not be loaded. {linkedError}</p>
        </Callout>
      )}

      {linked !== null && linked.length === 0 && (
        <p className="muted">No files are linked yet. Drop files below, or choose some already in the case folder.</p>
      )}
      {linked !== null && linked.length > 0 && (
        <Table
          caption="Linked files"
          rows={linked}
          rowKey={(name) => name}
          columns={[
            {
              key: 'name',
              header: 'File',
              className: 'file-name',
              render: (name) => {
                // Opened under the name the folder has, which may differ in case from the linked one.
                const entry = listing?.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase() && !candidate.isDir);
                if (!entry) return name;
                return (
                  <button type="button" className="link evidence-file-open" onClick={() => void opener.openCaseFile(folderPath, entry.name)}>
                    {name}
                  </button>
                );
              },
            },
            {
              key: 'status',
              className: 'col-fit',
              header: 'In the case folder',
              render: (name) => {
                if (listing === null) return <span className="muted">Not checked</span>;
                if (!missing.has(name)) return <Badge tone="success">Found</Badge>;
                return incomplete ? <span className="muted">Not checked</span> : <Badge tone="warning">Missing</Badge>;
              },
            },
            {
              key: 'size',
              header: 'Size',
              numeric: true,
              render: (name) => {
                const entry = listing?.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase() && !candidate.isDir);
                return entry ? formatBytes(entry.size) : '';
              },
            },
            {
              key: 'actions',
              className: 'col-fit',
              header: <span className="visually-hidden">Actions</span>,
              render: (name) => (
                <Button variant="ghost" onClick={() => setUnlinking(name)} aria-label={`Unlink ${name}`}>
                  Unlink
                </Button>
              ),
            },
          ]}
        />
      )}
      {missing.size > 0 && !incomplete && (
        <p className="hint">
          A file marked Missing is no longer in the case folder under that name.
          <More>It may have been moved or renamed. The link is kept so the record still shows what was collected.</More>
        </p>
      )}

      {incomplete && (
        <p className="hint">
          This case folder is too big to check fully, so a file marked “Not checked” may still be there.
          <More>
            It is very large or has folders many levels deep. Use “Open folder” on the case’s Files tab to look.
          </More>
        </p>
      )}

      <DropZone onDrop={(snapshot) => void onDrop(snapshot)} busy={busy || folderError !== null} busyTitle={busy ? 'Saving…' : 'Dropping files is unavailable'} title="Drag files for this item here">
        <p>
          {folderError !== null
            ? 'Dropping files is turned off until the case folder can be reached.'
            : 'Each file is saved at the top of the case folder and linked to this item. Nothing is ever overwritten.'}
        </p>
      </DropZone>

      <Dialog
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Choose files from the case folder"
        footer={
          <>
            <Button variant="primary" onClick={() => void linkPicked()} busy={busy} busyLabel="Linking…" disabled={picked.length === 0}>
              {picked.length === 1 ? 'Link 1 file' : `Link ${picked.length} files`}
            </Button>
            <Button variant="ghost" onClick={() => setChoosing(false)}>
              Cancel
            </Button>
          </>
        }
      >
        {available.length === 0 ? (
          <p className="muted">Every file in the case folder and its subfolders is already linked, or there are no files.</p>
        ) : (
          <div className="evidence-checklist" role="group" aria-label="Files in the case folder and its subfolders">
            {available.map((entry) => (
              <Checkbox
                key={entry.name}
                label={`${entry.name} (${formatBytes(entry.size)})`}
                checked={picked.includes(entry.name)}
                onChange={(on) => togglePicked(entry.name, on)}
              />
            ))}
          </div>
        )}
      </Dialog>

      {opener.view}

      <ConfirmDialog
        open={unlinking !== null}
        title="Unlink this file?"
        confirmLabel="Unlink file"
        onConfirm={confirmUnlink}
        onClose={() => setUnlinking(null)}
      >
        {unlinking !== null && `“${unlinking}” is no longer listed on this item. The file itself stays in the case folder, unchanged.`}
      </ConfirmDialog>
    </div>
  );
}
