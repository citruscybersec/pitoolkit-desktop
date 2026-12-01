import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { runCaseFileSavedHooks } from '../../app/registry';
import { NEW_OUTLOOK_LINE, fromNewOutlook, reportText, saveDrop, savedCount, type DropReport, type DropSnapshot } from '../../lib/drop';
import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { copyFilesIntoCase, createSubfolder, folderExists, listCaseFiles, pickFiles, type FileEntry } from '../../lib/files';
import { formatBytes, formatTimestamp } from '../../lib/format';
import { useCaseFileOpener } from '../../shared/CaseFileOpener';
import type { CaseRecord } from '../../shared/cases';
import { FolderOffline, saysUnreachable } from '../../shared/FolderOffline';
import { Button, Callout, Dialog, DropZone, Field, More, ShowMore, Table, TextInput, useShowMore, type TableColumn } from '../../ui';
import {
  crumbs,
  DEFAULT_SORT,
  fileTypeLabel,
  folderAt,
  nameFromCaseFolder,
  nextSort,
  rememberedPlace,
  rememberPlace,
  sortEntries,
  type Sort,
  type SortKey,
} from './browse';
import { CaseFolderCard } from './CaseFolderCard';

const appKind = insideApp ? 'desktop' : 'preview';

// The sort the PI last chose, kept for this session across cases and tabs.
let lastSort: Sort = DEFAULT_SORT;

/**
 * The case folder, browsed the way File Explorer shows it: select a folder
 * to look inside it, a file to open it. Drops and new folders go into the
 * folder on screen. Nothing here renames, moves or deletes.
 */
export function FilesTab({ record }: { record: CaseRecord }) {
  const caseFolder = record.folderPath;
  const caseId = record.id;

  // The subfolders gone into, from the case folder down.
  const [segments, setSegments] = useState<string[]>(() => rememberedPlace(caseId, caseFolder));
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  // The case folder itself cannot be reached (not just a subfolder gone).
  const [offline, setOffline] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<DropReport | null>(null);
  const [copied, setCopied] = useState(false);
  const [sort, setSort] = useState<Sort>(lastSort);
  const [naming, setNaming] = useState(false);
  // Said once after a new folder got a different name from the one typed.
  const [notice, setNotice] = useState<string | null>(null);
  const opener = useCaseFileOpener();

  const current = folderAt(caseFolder, segments);
  // A folder can hold thousands of files: 100 at a time, starting again in each folder.
  const filesShown = useShowMore(current);
  const inSubfolder = segments.length > 0;
  const here = inSubfolder ? `“${segments[segments.length - 1]}”` : 'the case folder';

  // Only the newest listing is shown: a slow network drive can answer for a
  // folder the PI has already left.
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const listed = await listCaseFiles(current);
      if (mine !== asked.current) return;
      setFiles(listed);
      setFolderError(null);
      setOffline(false);
    } catch (error) {
      const message = errorMessage(error);
      // Inside a subfolder, the subfolder may simply have been renamed: ask about the case folder itself.
      const caseFolderGone =
        saysUnreachable(message) && (current === caseFolder || !(await folderExists(caseFolder)));
      if (mine !== asked.current) return;
      setFiles(null);
      setFolderError(message);
      setOffline(caseFolderGone);
    }
  }, [current, caseFolder]);

  // Files saved into the folder from Outlook or File Explorer show up when
  // the PI comes back to this window.
  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  function goTo(next: string[]) {
    rememberPlace(caseId, caseFolder, next);
    setFiles(null);
    setFolderError(null);
    setActionError(null);
    setNotice(null);
    setSegments(next);
  }

  // A case pointed at another folder ("Change folder") starts at its top:
  // the subfolders of the old one mean nothing there.
  const shownFolder = useRef(caseFolder);
  useEffect(() => {
    if (shownFolder.current === caseFolder) return;
    shownFolder.current = caseFolder;
    rememberPlace(caseId, caseFolder, []);
    setSegments([]);
  }, [caseFolder, caseId]);

  function sortBy(key: SortKey) {
    lastSort = nextSort(sort, key);
    setSort(lastSort);
  }

  async function onDrop(snapshot: DropSnapshot) {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    setCopied(false);
    // Where the drop was made: the PI may go elsewhere while it saves.
    const into = current;
    const under = segments;
    // Other features (email intake, for one) read each saved file. Their
    // work must not hold up the next file or the report, and it never fails
    // the save: runCaseFileSavedHooks logs and swallows every error.
    const hookRuns: Promise<void>[] = [];
    try {
      setReport(
        await saveDrop(into, snapshot, (file, bytes) => {
          hookRuns.push(
            runCaseFileSavedHooks({
              caseId,
              folderPath: caseFolder,
              file: { ...file, name: nameFromCaseFolder(caseFolder, under, file.name) },
              bytes,
            }),
          );
        }),
      );
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
      await refresh();
    }
    await Promise.all(hookRuns);
  }

  async function addFiles() {
    if (busy) return;
    setActionError(null);
    try {
      const paths = await pickFiles('Choose files to copy into this case');
      if (paths.length === 0) return;
      setBusy(true);
      await copyFilesIntoCase(current, paths);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function copyReport() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(reportText(report, appKind));
      setCopied(true);
    } catch {
      setActionError('The report could not be copied. Select the text under "Technical details" and copy it by hand.');
    }
  }

  const sorted = files === null ? null : sortEntries(files, sort);

  const heading = (key: SortKey, label: string) => (
    <button type="button" className="cases-sort" onClick={() => sortBy(key)}>
      {label}
      <span className="cases-sort-mark" aria-hidden="true">
        {sort.key === key ? (sort.descending ? '▼' : '▲') : ''}
      </span>
    </button>
  );
  const sortOf = (key: SortKey): TableColumn<FileEntry>['sort'] =>
    sort.key !== key ? 'none' : sort.descending ? 'descending' : 'ascending';

  return (
    <>
      <CaseFolderCard caseId={caseId} folder={caseFolder} />

      {folderError !== null && offline && (
        <FolderOffline folder={caseFolder} onRetry={refresh}>
          <p>Files cannot be opened or added until it is back.</p>
        </FolderOffline>
      )}

      {folderError !== null && !offline && (
        <Callout
          tone="warning"
          action={
            <>
              <Button onClick={() => void refresh()}>Check again</Button>
              {inSubfolder && <Button onClick={() => goTo([])}>Go to the case folder</Button>}
            </>
          }
        >
          <p>{folderError}</p>
          {inSubfolder && <p>If this folder was renamed, moved or deleted in File Explorer, go back to the case folder.</p>}
        </Callout>
      )}

      {actionError !== null && (
        <p className="callout callout-warning" role="alert">
          {actionError}
        </p>
      )}

      <DropZone
        onDrop={(snapshot) => void onDrop(snapshot)}
        busy={busy || folderError !== null}
        busyTitle={busy ? 'Saving…' : 'Files cannot be added right now'}
        title="Drag emails and attachments here"
      >
        {folderError !== null ? (
          <p>Adding files is turned off until the folder can be reached. The rest of the case still works.</p>
        ) : (
          <p>
            Drag an email or an attachment straight from Outlook, or files from File Explorer. Each one is saved into{' '}
            {inSubfolder ? <strong>{here}</strong> : here}, the folder shown below. Nothing is ever overwritten.
          </p>
        )}
        <Button onClick={() => void addFiles()} disabled={busy || folderError !== null}>
          Add files…
        </Button>
      </DropZone>

      {report !== null && <DropResult report={report} copied={copied} onCopy={() => void copyReport()} />}

      <div className="section-header">
        <h2>Files in this case</h2>
        <div className="cases-files-actions">
          <Button onClick={() => setNaming(true)} disabled={folderError !== null}>
            New folder…
          </Button>
          {inSubfolder && (
            <Button variant="ghost" onClick={() => void opener.openFolderAt(current)}>
              Open in File Explorer
            </Button>
          )}
          <Button variant="ghost" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
      </div>
      <p className="hint">
        Select a folder to look inside it, or a file to open it. PIToolkit never changes a file already here.
        <More>
          To rename, move or delete a file, use File Explorer. Anything saved here from Outlook or File Explorer appears too.
        </More>
      </p>

      <nav className="cases-path" aria-label="Folder path">
        <Button variant="ghost" onClick={() => goTo(segments.slice(0, -1))} disabled={!inSubfolder} aria-label="Up one folder">
          ↑ Up
        </Button>
        <ol>
          {crumbs(segments).map((crumb) => (
            <li key={crumb.depth}>
              {crumb.depth === segments.length ? (
                <span className="cases-path-here" aria-current="location">
                  {crumb.label}
                </span>
              ) : (
                <button type="button" className="link" onClick={() => goTo(segments.slice(0, crumb.depth))}>
                  {crumb.label}
                </button>
              )}
            </li>
          ))}
        </ol>
      </nav>

      {notice !== null && (
        <p className="callout callout-info" role="status">
          {notice}
        </p>
      )}

      {sorted !== null && sorted.length === 0 && <p className="muted">This folder is empty.</p>}

      {sorted !== null && sorted.length > 0 && (
        <>
          <Table
            caption={`Files in ${inSubfolder ? segments.join(', ') : 'the case folder'}`}
            rows={sorted.slice(0, filesShown.limit)}
            rowKey={(entry) => `${entry.isDir ? 'd' : 'f'}:${entry.name}`}
            columns={[
              {
                key: 'name',
                header: heading('name', 'Name'),
                sort: sortOf('name'),
                className: 'file-name',
                render: (entry) => (
                  <button
                    type="button"
                    className="link cases-file-open"
                    onClick={() => (entry.isDir ? goTo([...segments, entry.name]) : void opener.openCaseFile(current, entry.name))}
                  >
                    <EntryIcon isDir={entry.isDir} />
                    {entry.name}
                    {entry.isDir && <span className="visually-hidden"> (folder)</span>}
                  </button>
                ),
              },
              {
                key: 'modified',
                className: 'col-fit',
                header: heading('modified', 'Date modified'),
                sort: sortOf('modified'),
                render: (entry) => formatTimestamp(entry.modifiedMs),
              },
              { key: 'type', className: 'col-fit', header: heading('type', 'Type'), sort: sortOf('type'), render: (entry) => fileTypeLabel(entry) },
              {
                key: 'size',
                className: 'col-fit',
                header: heading('size', 'Size'),
                sort: sortOf('size'),
                numeric: true,
                render: (entry) => (entry.isDir ? '' : formatBytes(entry.size)),
              },
            ]}
          />
          <ShowMore shown={Math.min(filesShown.limit, sorted.length)} total={sorted.length} noun="files and folders" onMore={filesShown.more} />
        </>
      )}

      <NewFolderDialog
        open={naming}
        parent={current}
        where={here}
        onClose={() => setNaming(false)}
        onCreated={(typed, madeAs) => {
          setNaming(false);
          setNotice(
            madeAs !== typed
              ? `The folder was named “${madeAs}”. Windows does not allow some characters in a name, so they were replaced.`
              : null,
          );
          void refresh();
        }}
      />
      {opener.view}
    </>
  );
}

/** A small folder or page, so folders stand out from files at a glance. Decoration only. */
function EntryIcon({ isDir }: { isDir: boolean }) {
  return (
    <svg className={`cases-entry-icon${isDir ? ' cases-entry-icon-folder' : ''}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {isDir ? (
        <path d="M1.5 3.5a1 1 0 0 1 1-1h3.2l1.5 1.5h6.3a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />
      ) : (
        <path d="M3.5 1.5h6l3 3v9.5a.5.5 0 0 1-.5.5h-8.5a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5zM9.5 1.5v3h3" />
      )}
    </svg>
  );
}

function NewFolderDialog(props: {
  open: boolean;
  parent: string;
  where: string;
  onClose: () => void;
  /** The name as typed (trimmed) and the name the folder was given. */
  onCreated: (typed: string, madeAs: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // A fresh box each time the dialog opens.
  useEffect(() => {
    if (props.open) {
      setName('');
      setError(null);
    }
  }, [props.open]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (name.trim() === '') {
      setError('Type a name for the new folder.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const path = await createSubfolder(props.parent, name);
      props.onCreated(name.trim(), path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="New folder"
      size="small"
      footer={
        <>
          <Button variant="primary" type="submit" form="cases-new-folder" busy={saving}>
            Create folder
          </Button>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="cases-new-folder" onSubmit={(event) => void create(event)} noValidate>
        <Field
          label="Folder name"
          required
          error={error}
          hint={`It is made inside ${props.where}. For example: Photos, Court documents, Surveillance video.`}
        >
          <TextInput value={name} onChange={setName} maxLength={120} />
        </Field>
      </form>
    </Dialog>
  );
}

function DropResult(props: { report: DropReport; copied: boolean; onCopy: () => void }) {
  const { report } = props;
  const saved = savedCount(report);
  const failed = report.files.length - saved;
  const nothingArrived = report.files.length === 0;
  const newOutlook = fromNewOutlook(report);

  let summary: string;
  if (nothingArrived) {
    summary = 'Nothing arrived as a file.';
  } else if (failed === 0) {
    summary = saved === 1 ? '1 file saved.' : `${saved} files saved.`;
  } else {
    summary = `${saved} saved, ${failed} not saved.`;
  }

  return (
    <div className={`card cases-result ${nothingArrived || failed > 0 ? 'cases-result-problem' : 'cases-result-ok'}`} role="status">
      <div className="cases-result-header">
        <h2>Last drop: {summary}</h2>
        <Button onClick={props.onCopy}>{props.copied ? 'Copied' : 'Copy report'}</Button>
      </div>

      {nothingArrived && newOutlook && (
        <p>
          {NEW_OUTLOOK_LINE} Save it from Outlook into the case folder, then return here.{' '}
          <More>
            For an email, use Save as in Outlook. For an attachment, use Download. Choose the case folder shown above,
            or save anywhere and move the file there with Open folder. It will appear in the list below. Dragging
            straight into PIToolkit works from classic Outlook.
          </More>
        </p>
      )}

      {nothingArrived && !newOutlook && (
        <p>
          The app was offered no files. In Outlook, use File › Save As to save the email into the case folder, then
          return here. It will appear in the list below. Please also send the report so this can be fixed.
        </p>
      )}

      {report.files.length > 0 && (
        <ul className="cases-result-list">
          {report.files.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              <span className="file-name">{file.name}</span>{' '}
              {file.savedAs !== undefined ? (
                <span className="muted">
                  {formatBytes(file.size)}
                  {file.savedAs !== file.name ? `, saved as "${file.savedAs}"` : ''}
                </span>
              ) : (
                <span className="problem">{file.error}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <details>
        <summary>Technical details</summary>
        <pre>{reportText(report, appKind)}</pre>
      </details>
    </div>
  );
}
