import { useEffect, useState, type FormEvent } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { folderExists, pickFolder } from '../../lib/files';
import { DEFAULT_PARENT_FOLDER, getSetting } from '../../lib/settings';
import { arrivalKey, leaveArrivalNotice } from '../../shared/arrivalNotice';
import {
  CASE_STATUS_LABELS,
  caseFolderRefusal,
  createCase,
  findCaseByFolder,
  folderTakenMessage,
  type CaseRecord,
  type CaseStatus,
} from '../../shared/cases';
import { Button, ButtonLink, Callout, DateInput, Field, FieldRow, More, PageHeader, Select, TextInput } from '../../ui';
import { CaseDetailsFields, CaseSummaryField, emptyCaseDetails, type CaseDetailsValues } from './CaseDetailsFields';
import { closedAtForExisting, folderNameOf } from './existing';

const STATUS_OPTIONS = (['open', 'on_hold', 'closed'] as const).map((value) => ({ value, label: CASE_STATUS_LABELS[value] }));

// Adding several old cases one after another: start from the status chosen last time.
let lastStatus: CaseStatus | '' = '';

/**
 * Adds a case for work that already has a folder. The folder is linked as
 * it is: nothing in it is copied, moved, renamed or read.
 */
export function AddExistingCaseForm() {
  const [folder, setFolder] = useState('');
  const [alreadyLinked, setAlreadyLinked] = useState<CaseRecord | null>(null);
  /** Why the chosen folder cannot be this case's folder, shown under it; "Add case" waits until another is chosen. */
  const [folderRefusal, setFolderRefusal] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState<CaseDetailsValues>(emptyCaseDetails);
  const [summary, setSummary] = useState('');
  const [status, setStatus] = useState<CaseStatus | ''>(lastStatus);
  const [dateClosed, setDateClosed] = useState('');
  const [startIn, setStartIn] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Open the folder picker where case folders are kept.
  useEffect(() => {
    let cancelled = false;
    getSetting(DEFAULT_PARENT_FOLDER)
      .then((saved) => {
        if (!cancelled && saved) setStartIn(saved);
      })
      .catch(() => {
        // The picker then opens wherever Windows last left it.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function chooseFolder() {
    setError(null);
    try {
      const chosen = await pickFolder('Choose the case’s existing folder', folder || startIn);
      if (!chosen) return;
      setFolder(chosen);
      setAlreadyLinked(null);
      setFolderRefusal(null);
      // Every case, closed ones too: a folder belongs to one case.
      const linked = await findCaseByFolder(chosen);
      setAlreadyLinked(linked);
      // Said at once, under the folder, so the PI does not fill in the whole form for a folder that cannot be used.
      if (!linked) setFolderRefusal(await caseFolderRefusal(chosen, { newCaseLocation: startIn ?? null }));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);

    if (folder === '') {
      setError('Choose the folder this case’s files are in.');
      return;
    }
    const cleanTitle = title.trim();
    if (cleanTitle === '') {
      setError('Enter a title for the case.');
      return;
    }
    if (status === '') {
      setError('Choose whether the case is open, on hold or closed.');
      return;
    }

    setSaving(true);
    try {
      const linked = await findCaseByFolder(folder);
      if (linked) {
        setAlreadyLinked(linked);
        throw new Error(folderTakenMessage(linked));
      }
      const problem = await caseFolderRefusal(folder, { newCaseLocation: startIn ?? null });
      if (problem) {
        setFolderRefusal(problem);
        setSaving(false);
        return;
      }
      if (!(await folderExists(folder))) {
        throw new Error(`The folder "${folder}" cannot be reached. If it is on a network drive, check that the drive is connected.`);
      }
      const closedAt = status === 'closed' ? closedAtForExisting(dateClosed) : null;
      const created = await createCase(
        { title: cleanTitle, ...details, summary, folderPath: folder, status, closedAt },
        'existing_folder',
      );
      lastStatus = status;
      if (created.warning !== undefined) leaveArrivalNotice(arrivalKey.case(created.id), created.warning);
      // To the Files tab, which shows what is already in the folder.
      navigate(`/cases/${created.id}/files`, { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
      setSaving(false);
    }
  }

  const folderName = folderNameOf(folder);

  return (
    <section className="narrow">
      <PageHeader title="Add an existing case" back={{ to: '/cases', label: 'All cases' }} />
      <p className="hint">
        For work that already has a folder. Nothing in the folder is copied, moved, renamed or changed.
        <More>The case is linked to the folder as it is, and its files appear on the case’s Files tab.</More>
      </p>

      <form className="card form" onSubmit={(event) => void submit(event)} noValidate>
        <fieldset className="field" disabled={saving}>
          <legend>The case’s folder</legend>
          <div className="path-row">
            <span className={folder ? 'path' : 'path path-empty'}>{folder || 'No folder chosen'}</span>
            <Button onClick={() => void chooseFolder()}>{folder ? 'Choose another…' : 'Choose folder…'}</Button>
          </div>
        </fieldset>

        {alreadyLinked !== null && (
          <Callout tone="warning">
            <p>
              This folder is already linked to the case{' '}
              <Link to={`/cases/${alreadyLinked.id}`} className="link">
                {alreadyLinked.title}
              </Link>
              . Choose another folder, or open that case.
            </p>
          </Callout>
        )}
        {folderRefusal !== null && (
          <Callout tone="warning">
            <p>{folderRefusal}</p>
          </Callout>
        )}

        <Field label="Case title" required>
          <TextInput value={title} onChange={setTitle} placeholder="Smith v. Jones, subpoena service" maxLength={200} disabled={saving} />
        </Field>
        {folderName !== '' && title.trim() !== folderName && (
          <p className="cases-use-name">
            <Button variant="ghost" onClick={() => setTitle(folderName.slice(0, 200))} disabled={saving}>
              Use the folder’s name: “{folderName}”
            </Button>
          </p>
        )}

        <FieldRow>
          <Field label="Status" required hint="Closed cases are kept for reference. They are under “Show” on the Cases screen.">
            <Select
              value={status}
              onChange={(value) => {
                setStatus(value as CaseStatus | '');
                setError(null);
              }}
              options={STATUS_OPTIONS}
              placeholder="Choose…"
              disabled={saving}
            />
          </Field>
          {status === 'closed' && (
            <Field label="Date closed" hint="When the work finished, if you know it. Left empty, today is recorded.">
              <DateInput value={dateClosed} onChange={setDateClosed} disabled={saving} />
            </Field>
          )}
        </FieldRow>

        <CaseDetailsFields values={details} onChange={setDetails} disabled={saving} />

        <CaseSummaryField value={summary} onChange={setSummary} disabled={saving} />

        {error !== null && (
          <p className="callout callout-warning" role="alert">
            {error}
          </p>
        )}

        <div className="actions">
          <Button type="submit" variant="primary" busy={saving} busyLabel="Adding…" disabled={alreadyLinked !== null || folderRefusal !== null}>
            Add case
          </Button>
          {saving ? (
            <Button variant="ghost" disabled>
              Cancel
            </Button>
          ) : (
            <ButtonLink to="/cases" variant="ghost">
              Cancel
            </ButtonLink>
          )}
        </div>
      </form>
    </section>
  );
}
