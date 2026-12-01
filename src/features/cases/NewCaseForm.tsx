import { useState, type FormEvent } from 'react';

import { navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { arrivalKey, leaveArrivalNotice, type Created } from '../../shared/arrivalNotice';
import { createCase, type CaseRecord } from '../../shared/cases';
import {
  CaseFolderChooser,
  caseFolderProblem,
  initialCaseFolderChoice,
  resolveCaseFolder,
  type CaseFolderChoice,
} from '../../shared/CaseFolderChooser';
import { Button, ButtonLink, Field, PageHeader, TextInput } from '../../ui';
import { CaseDetailsFields, CaseSummaryField, emptyCaseDetails, type CaseDetailsValues } from './CaseDetailsFields';

export function NewCaseForm() {
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState<CaseDetailsValues>(emptyCaseDetails);
  const [summary, setSummary] = useState('');
  const [folder, setFolder] = useState<CaseFolderChoice>(initialCaseFolderChoice);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);

    const cleanTitle = title.trim();
    if (cleanTitle === '') {
      setError('Enter a title for the case.');
      return;
    }
    const problem = caseFolderProblem(folder);
    if (problem) {
      setError(problem);
      return;
    }

    setSaving(true);
    try {
      const { folderPath, created: folderCreated } = await resolveCaseFolder(folder, cleanTitle);
      let created: Created<CaseRecord>;
      try {
        created = await createCase({ title: cleanTitle, ...details, summary, folderPath }, 'new_case');
      } catch (caught) {
        const detail = errorMessage(caught);
        throw new Error(
          folderCreated
            ? `The folder "${folderPath}" was created, but the case could not be saved: ${detail} To try again, choose "Link an existing folder" and pick that folder.`
            : `The case could not be saved: ${detail}`,
        );
      }
      if (created.warning !== undefined) leaveArrivalNotice(arrivalKey.case(created.id), created.warning);
      // Straight to the drop area: dragging in the request is the next step.
      navigate(`/cases/${created.id}/files`, { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
      setSaving(false);
    }
  }

  return (
    <section className="narrow">
      <PageHeader title="New case" back={{ to: '/cases', label: 'All cases' }} />

      <form className="card form" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Case title" required>
          <TextInput value={title} onChange={setTitle} placeholder="Smith v. Jones, subpoena service" maxLength={200} autoFocus />
        </Field>

        <CaseDetailsFields values={details} onChange={setDetails} disabled={saving} />

        <CaseSummaryField value={summary} onChange={setSummary} disabled={saving} />

        <CaseFolderChooser value={folder} onChange={setFolder} disabled={saving} />

        {error !== null && (
          <p className="callout callout-warning" role="alert">
            {error}
          </p>
        )}

        <div className="actions">
          <Button type="submit" variant="primary" busy={saving} busyLabel="Creating…">
            Create case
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
