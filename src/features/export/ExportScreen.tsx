import { useCallback, useEffect, useRef, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { openFolder, pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { todayIso } from '../../lib/format';
import { useSectionsOff } from '../../lib/sections';
import { listCases, type CaseRecord } from '../../shared/cases';
import { Badge, Button, Callout, Card, DateInput, EmptyState, Field, FieldRow, More, PageHeader, Select, Table } from '../../ui';
import { runExport, type ExportPlan, type ExportResult, type FileResult, type Progress } from './engine';
import { billingRangeProblem } from './rules';

type Running = { plan: ExportPlan['type']; progress: Progress | null };

function firstOfMonth(): string {
  return `${todayIso().slice(0, 8)}01`;
}

export function ExportScreen() {
  // A section that is off is only hidden: its records are still the PI's, and still exported.
  const off = useSectionsOff();
  const [cases, setCases] = useState<CaseRecord[] | null>(null);
  const [casesError, setCasesError] = useState<string | null>(null);
  const [caseId, setCaseId] = useState('');
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(() => todayIso());
  const [running, setRunning] = useState<Running | null>(null);
  const [result, setResult] = useState<{ title: string; value: ExportResult } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadCases = useCallback(async () => {
    try {
      const list = await listCases({ status: 'all' });
      if (!mounted.current) return;
      setCases(list);
      setCasesError(null);
    } catch (error) {
      if (!mounted.current) return;
      setCasesError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const rangeProblem = billingRangeProblem(from, to);

  async function start(plan: ExportPlan, title: string) {
    setFailure(null);
    setOpenError(null);
    let parent: string | null;
    try {
      parent = await pickFolder('Choose where to save the export');
    } catch (error) {
      setFailure(errorMessage(error));
      return;
    }
    if (parent === null) return; // the PI changed their mind
    const refused = await appFolderRefusal(parent);
    if (refused) {
      setFailure(refused);
      return;
    }
    setResult(null);
    setRunning({ plan: plan.type, progress: null });
    try {
      const value = await runExport({
        parentFolder: parent,
        plan,
        appVersion: __APP_VERSION__,
        onProgress: (progress) => {
          if (mounted.current) setRunning({ plan: plan.type, progress });
        },
      });
      if (mounted.current) setResult({ title, value });
    } catch (error) {
      if (mounted.current) setFailure(errorMessage(error));
    } finally {
      if (mounted.current) setRunning(null);
    }
  }

  async function showFolder(path: string) {
    setOpenError(null);
    try {
      await openFolder(path);
    } catch (error) {
      setOpenError(errorMessage(error));
    }
  }

  const busy = running !== null;
  const progressText =
    running?.progress && running.progress.done < running.progress.total
      ? `Saving ${running.progress.fileName} (${running.progress.done + 1} of ${running.progress.total})…`
      : 'Saving…';

  return (
    <section className="readable">
      <PageHeader
        title="Export"
        meta="Copy your records into spreadsheet files that open in Excel. Nothing is changed or removed from the app."
      />

      {failure !== null && (
        <Callout tone="warning">
          <p>The export could not be made. {failure}</p>
        </Callout>
      )}

      <div className="export-grid">
        <Card className="export-card">
          <h2>Everything</h2>
          <p>One file for each kind of record: cases, contacts, tasks, service, surveillance, evidence, billing and more.</p>
          {off.size > 0 && <p className="hint">Records in sections you turned off are included too.</p>}
          <div className="actions">
            <Button
              variant="primary"
              disabled={busy}
              busy={running?.plan === 'everything'}
              busyLabel={progressText}
              onClick={() => void start({ type: 'everything' }, 'Everything')}
            >
              Export everything…
            </Button>
          </div>
        </Card>

        <Card className="export-card">
          <h2>One case</h2>
          <p>The same files, with only the records of the case you choose.</p>
          {casesError !== null ? (
            <Callout tone="warning" action={<Button onClick={() => void loadCases()}>Try again</Button>}>
              <p>The case list could not be loaded. {casesError}</p>
            </Callout>
          ) : cases === null ? (
            <p className="muted">Loading cases…</p>
          ) : cases.length === 0 ? (
            <p className="muted">There are no cases yet. Add a case to export it.</p>
          ) : (
            <Field label="Case">
              <Select
                value={caseId}
                onChange={setCaseId}
                placeholder="Choose a case"
                options={cases.map((record) => ({
                  value: String(record.id),
                  label: record.status === 'closed' ? `${record.title} (closed)` : record.title,
                }))}
                disabled={busy}
              />
            </Field>
          )}
          <div className="actions">
            <Button
              variant="primary"
              disabled={busy || caseId === ''}
              busy={running?.plan === 'case'}
              busyLabel={progressText}
              onClick={() => {
                const chosen = cases?.find((record) => String(record.id) === caseId);
                void start({ type: 'case', caseId: Number(caseId) }, chosen?.title ?? 'One case');
              }}
            >
              Export this case…
            </Button>
          </div>
        </Card>

        {!off.has('billing') && (
          <Card className="export-card">
            <h2>Billing for a date range</h2>
            <p>
              Time, expenses, service fees and invoices between two dates, for your accountant.
              <More label="More about the dates">
                Both days are included. Time and expenses are chosen by their date, service fees by the day the papers
                were served (or the job was added, if they have not been served), and invoices by the date they were
                issued.
              </More>
            </p>
            <div className="export-dates">
              <FieldRow>
                <Field label="From">
                  <DateInput value={from} onChange={setFrom} disabled={busy} />
                </Field>
                <Field label="To">
                  <DateInput value={to} onChange={setTo} disabled={busy} />
                </Field>
              </FieldRow>
            </div>
            {rangeProblem !== null && <p className="problem">{rangeProblem}</p>}
            <div className="actions">
              <Button
                variant="primary"
                disabled={busy || rangeProblem !== null}
                busy={running?.plan === 'billing'}
                busyLabel={progressText}
                onClick={() => void start({ type: 'billing', from, to }, 'Billing')}
              >
                Export billing…
              </Button>
            </div>
          </Card>
        )}
      </div>

      {result !== null && (
        <section aria-labelledby="export-result-heading" className="export-result">
          <div className="section-header">
            <h2 id="export-result-heading">{result.value.complete ? 'Export saved' : 'Export not finished'}</h2>
            <Button onClick={() => void showFolder(result.value.folderPath)}>Open folder</Button>
          </div>
          {!result.value.complete && (
            <Callout tone="warning">
              <p>
                Some files were not saved. The files marked below as saved are in the folder and were kept. Check that
                the folder can still be reached, then run the export again; it will make a new folder.
              </p>
            </Callout>
          )}
          {openError !== null && (
            <Callout tone="warning">
              <p>{openError}</p>
            </Callout>
          )}
          <p>
            {result.title} was saved in <span className="path">{result.value.folderPath}</span>
          </p>
          <ResultTable files={result.value.files} readme={result.value.readme} />
        </section>
      )}

      {result === null && !busy && (
        <div className="export-empty">
          <EmptyState title="Nothing exported yet">
            Choose one of the {off.has('billing') ? 'two' : 'three'} exports above. You pick a folder, and the export
            makes a new folder inside it with the files and a README that explains them.
          </EmptyState>
        </div>
      )}
    </section>
  );
}

type Row = Pick<FileResult, 'fileName' | 'state' | 'rows' | 'error'> & { name: string };

function ResultTable({ files, readme }: { files: FileResult[]; readme: ExportResult['readme'] }) {
  const rows: Row[] = [
    ...files.map((file) => ({ ...file, name: file.savedAs ?? file.fileName })),
    { name: 'README.txt', fileName: 'README.txt', state: readme.state, rows: null, error: readme.error },
  ];
  return (
    <Table
      caption="Files in the export"
      rows={rows}
      rowKey={(row) => row.fileName}
      columns={[
        { key: 'file', header: 'File', render: (row) => row.name },
        { key: 'rows', header: 'Rows', numeric: true, render: (row) => (row.rows === null ? '' : row.rows) },
        {
          key: 'state',
          header: 'Result',
          render: (row) =>
            row.state === 'written' ? (
              <Badge tone="success">Saved</Badge>
            ) : row.state === 'failed' ? (
              <>
                <Badge tone="danger">Not saved</Badge> <span className="muted">{row.error}</span>
              </>
            ) : (
              <Badge tone="warning">Not tried</Badge>
            ),
        },
      ]}
    />
  );
}
