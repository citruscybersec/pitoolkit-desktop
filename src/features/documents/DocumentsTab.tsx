// The case's "Documents" tab: the Word documents that can be made from this
// case's records, and which templates are in use.

import { useCallback, useEffect, useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { folderExists } from '../../lib/files';
import { FolderOffline } from '../../shared/FolderOffline';
import { BUSINESS_SETTINGS_PATH } from '../service/checklist';
import { formatMoney } from '../../lib/format';
import { useSectionsOff, type SectionId } from '../../lib/sections';
import type { CaseRecord } from '../../shared/cases';
import { Button, Callout, Card, Checkbox, EmptyState, Field, More, Select } from '../../ui';
import { InvoiceStatusBadge } from '../billing/parts';
import { listInvoices, type Invoice } from '../billing/repo';
import { StatusBadge } from '../service/parts';
import { listJobsForCase, type ServiceJob } from '../service/repo';
import { listSessions, type SessionListItem } from '../surveillance/repo';
import {
  ALL_REPORT_SECTIONS,
  REPORT_SECTIONS,
  REPORT_SECTION_LABELS,
  businessMissing,
  loadBusinessDetails,
  prepareInvestigationReport,
  prepareInvoice,
  prepareSurveillanceLog,
  type MissingFact,
  type ReportSections,
} from './data';
import { ProofOfServiceCreator } from './buttons';
import { DocumentCreator } from './DocumentCreator';
import { weekdayDate } from './formatting';
import { TEMPLATE_FILES, TEMPLATE_IDS, TEMPLATE_LABELS, type TemplateId } from './templateFiles';
import { chooseTemplates, type TemplateChoice } from './templates';

/** The report's sections that come from a section of the app, left out while it is off. */
const REPORT_SECTION_SOURCES: Partial<Record<(typeof REPORT_SECTIONS)[number], SectionId>> = {
  surveillance: 'surveillance',
  evidence: 'evidence',
  service: 'service',
};

/** The templates for documents made from a section of the app, not listed while it is off. */
const TEMPLATE_SOURCES: Partial<Record<TemplateId, SectionId>> = {
  invoice: 'billing',
  'proof-of-service': 'service',
  'surveillance-log': 'surveillance',
};

type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'error'; message: string };

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [Loaded<T>, () => void] {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' });
  // `deps` decide when to load again, as for useEffect.
  const run = useCallback(load, deps);
  const reload = useCallback(() => {
    void run().then(
      (value) => setLoaded({ state: 'ready', value }),
      (error: unknown) => setLoaded({ state: 'error', message: errorMessage(error) }),
    );
  }, [run]);
  useEffect(() => {
    let current = true;
    setLoaded({ state: 'loading' });
    void run().then(
      (value) => current && setLoaded({ state: 'ready', value }),
      (error: unknown) => current && setLoaded({ state: 'error', message: errorMessage(error) }),
    );
    return () => {
      current = false;
    };
  }, [run]);
  return [loaded, reload];
}

export function DocumentsTab({ record }: { record: CaseRecord }) {
  const caseId = record.id;
  const [folderOk, setFolderOk] = useState<boolean | null>(null);
  const [templates, reloadTemplates] = useLoad(() => chooseTemplates(), []);
  const [settingsFacts] = useLoad<MissingFact[]>(async () => businessMissing(await loadBusinessDetails(), { license: true }), []);
  const [jobs, reloadJobs] = useLoad<ServiceJob[]>(() => listJobsForCase(caseId), [caseId]);
  const [invoices, reloadInvoices] = useLoad<Invoice[]>(() => listInvoices({ caseId }), [caseId]);
  const [sections, setSections] = useState<ReportSections>(ALL_REPORT_SECTIONS);
  const [sessions, reloadSessions] = useLoad<SessionListItem[]>(() => listSessions(caseId), [caseId]);
  // `all`, or the id of one session.
  const [logCovers, setLogCovers] = useState('all');
  // Documents made from another section's records are offered only while that section is on.
  const off = useSectionsOff();
  const reportSections = REPORT_SECTIONS.filter((section) => {
    const source = REPORT_SECTION_SOURCES[section];
    return source === undefined || !off.has(source);
  });
  const sectionsChosen: ReportSections = { ...sections };
  for (const section of REPORT_SECTIONS) if (!reportSections.includes(section)) sectionsChosen[section] = false;

  // The same for the list of templates: one for a document this case cannot make is not named.
  const templateIds = TEMPLATE_IDS.filter((id) => {
    const source = TEMPLATE_SOURCES[id];
    return source === undefined || !off.has(source);
  });

  const checkFolder = useCallback(async () => {
    setFolderOk(await folderExists(record.folderPath));
  }, [record.folderPath]);

  useEffect(() => {
    void checkFolder();
  }, [checkFolder]);

  return (
    <div className="documents-tab">
      <p className="documents-intro">
        Each document is filled in from this case’s records and saved into the case folder as a Word file, which you can
        change in Word before you send it. Nothing already in the folder is ever replaced.
      </p>

      {folderOk === false && (
        <FolderOffline folder={record.folderPath} onRetry={checkFolder}>
          <p>No document can be created until it is back.</p>
        </FolderOffline>
      )}

      <TemplatesInUse loaded={templates} onRetry={reloadTemplates} ids={templateIds} />

      {settingsFacts.state === 'ready' && settingsFacts.value.length > 0 && (
        <Callout tone="warning">
          <div className="documents-missing">
            <p>
              <strong>Your details in Settings are not complete,</strong> so these are blank at the top of every document:
            </p>
            <ul>
              {settingsFacts.value.map((fact) => (
                <li key={fact.text}>{fact.text}</li>
              ))}
            </ul>
            <p>
              <Link to={BUSINESS_SETTINGS_PATH} className="link">
                Open Settings
              </Link>
            </p>
          </div>
        </Callout>
      )}

      <section className="documents-section">
        <DocumentCreator
          headingLevel={2}
          primary
          title="Investigation report"
          meta="The case details, then the sections you choose. Findings and Conclusion are left blank for you to write."
          prepare={() => prepareInvestigationReport(caseId, sectionsChosen)}
          refreshKey={JSON.stringify(sectionsChosen)}
          hideSettingsFacts
        >
          <fieldset className="documents-sections">
            <legend>Sections to include</legend>
            {reportSections.map((section) => (
              <Checkbox
                key={section}
                label={REPORT_SECTION_LABELS[section]}
                checked={sections[section]}
                onChange={(checked) => setSections((current) => ({ ...current, [section]: checked }))}
              />
            ))}
          </fieldset>
        </DocumentCreator>
      </section>

      {!off.has('surveillance') && (
        <section className="documents-section">
          {/* With sessions, the card below is headed "Surveillance log" itself. */}
          {!(sessions.state === 'ready' && sessions.value.length > 0) && <h2>Surveillance log</h2>}
          {sessions.state === 'loading' && <p className="muted">Loading surveillance sessions…</p>}
          {sessions.state === 'error' && (
            <Callout tone="warning" action={<Button onClick={reloadSessions}>Try again</Button>}>
              <p>The surveillance sessions could not be loaded. {sessions.message}</p>
            </Callout>
          )}
          {sessions.state === 'ready' && sessions.value.length === 0 && (
            <EmptyState title="No surveillance sessions on this case">
              A surveillance log is made from the case’s sessions. Start a session, and write its log, in the{' '}
              <Link to={`/cases/${caseId}/surveillance`} className="link">
                Surveillance tab
              </Link>
              .
            </EmptyState>
          )}
          {sessions.state === 'ready' && sessions.value.length > 0 && (
            <DocumentCreator
              headingLevel={2}
              title="Surveillance log"
              meta="Each session’s date, start and end, who and where, and its log in time order."
              prepare={() => prepareSurveillanceLog(caseId, logCovers === 'all' ? null : Number(logCovers))}
              refreshKey={logCovers}
              hideSettingsFacts
            >
              <Field label="Sessions to include">
                <Select value={logCovers} onChange={setLogCovers} options={logOptions(sessions.value)} />
              </Field>
            </DocumentCreator>
          )}
        </section>

      )}

      {!off.has('service') && (
        <section className="documents-section" aria-labelledby="documents-proof-heading">
          <h2 id="documents-proof-heading">Proof of service</h2>
          {jobs.state === 'loading' && <p className="muted">Loading service jobs…</p>}
          {jobs.state === 'error' && (
            <Callout tone="warning" action={<Button onClick={reloadJobs}>Try again</Button>}>
              <p>The service jobs could not be loaded. {jobs.message}</p>
            </Callout>
          )}
          {jobs.state === 'ready' && jobs.value.length === 0 && (
            <EmptyState title="No service jobs on this case">
              A proof of service is made from a service job. Add a job, with its attempts and the details of service, in
              the{' '}
              <Link to={`/cases/${caseId}/service`} className="link">
                Service of process tab
              </Link>
              .
            </EmptyState>
          )}
          {jobs.state === 'ready' &&
            jobs.value.map((job) => (
              <ProofOfServiceCreator
                key={job.id}
                jobId={job.id}
                title={
                  <span className="documents-title-line">
                    <Link to={`/service/${job.id}`} className="link">
                      {job.recipientName}
                    </Link>
                    <StatusBadge status={job.status} />
                  </span>
                }
                meta={job.status === 'served' ? 'A proof of service, with every attempt.' : 'A record of the attempts made.'}
              />
            ))}
        </section>

      )}

      {!off.has('billing') && (
        <section className="documents-section" aria-labelledby="documents-invoices-heading">
          <h2 id="documents-invoices-heading">Invoices</h2>
          {invoices.state === 'loading' && <p className="muted">Loading invoices…</p>}
          {invoices.state === 'error' && (
            <Callout tone="warning" action={<Button onClick={reloadInvoices}>Try again</Button>}>
              <p>The invoices could not be loaded. {invoices.message}</p>
            </Callout>
          )}
          {invoices.state === 'ready' && invoices.value.length === 0 && (
            <EmptyState title="No invoices on this case">
              An invoice document is made from an invoice. Create one from the case’s work not invoiced yet in the{' '}
              <Link to={`/cases/${caseId}/billing`} className="link">
                Time &amp; billing tab
              </Link>
              .
            </EmptyState>
          )}
          {invoices.state === 'ready' &&
            invoices.value.map((invoice) => (
              <DocumentCreator
                key={invoice.id}
                title={
                  <span className="documents-title-line">
                    <Link to={`/billing/invoices/${invoice.id}`} className="link">
                      Invoice {invoice.number}
                    </Link>
                    <InvoiceStatusBadge status={invoice.status} />
                  </span>
                }
                meta={`Total ${formatMoney(invoice.totalCents)}${invoice.billToName ? ` · Bill to ${invoice.billToName}` : ''}`}
                prepare={() => prepareInvoice(invoice.id, { caseId })}
                hideSettingsFacts
              />
            ))}
        </section>
      )}
    </div>
  );
}

/** "Every session", then each session oldest first, numbered as in the log itself. */
function logOptions(sessions: readonly SessionListItem[]): { value: string; label: string }[] {
  const oldestFirst = [...sessions].reverse();
  return [
    { value: 'all', label: sessions.length === 1 ? 'The one session' : `Every session (${sessions.length})` },
    ...oldestFirst.map((session, index) => ({ value: String(session.id), label: `Session ${index + 1}: ${weekdayDate(session.sessionDate)}` })),
  ];
}

function templateLine(id: TemplateId, choice: TemplateChoice | undefined) {
  if (!choice || choice.source === 'built-in') {
    return (
      <>
        {TEMPLATE_LABELS[id]}: <span className="muted">the built-in template</span>
      </>
    );
  }
  return (
    <>
      {TEMPLATE_LABELS[id]}: your template <span className="path">{choice.path}</span>
    </>
  );
}

function TemplatesInUse({
  loaded,
  onRetry,
  ids,
}: {
  loaded: Loaded<Record<TemplateId, TemplateChoice>>;
  onRetry: () => void;
  ids: readonly TemplateId[];
}) {
  if (loaded.state === 'loading') return <p className="muted">Checking the templates…</p>;
  if (loaded.state === 'error') {
    return (
      <Callout tone="warning" action={<Button onClick={onRetry}>Try again</Button>}>
        <p>Which templates to use could not be worked out. {loaded.message}</p>
      </Callout>
    );
  }
  const choices = loaded.value;
  const problems = [...new Set(ids.map((id) => choices[id]).filter((c) => c.problem && c.note).map((c) => c.note as string))];
  return (
    <Card className="documents-templates">
      <h2 className="caps">Templates in use</h2>
      <ul>
        {ids.map((id) => (
          <li key={id}>{templateLine(id, choices[id])}</li>
        ))}
      </ul>
      {problems.map((note) => (
        <Callout key={note} tone="warning">
          <p>{note}</p>
        </Callout>
      ))}
      <p className="hint">
        To use your own templates, choose a folder under Document templates in{' '}
        <Link to="/settings" className="link">Settings</Link>.
        <More>Put Word files in it named {ids.map((id) => TEMPLATE_FILES[id]).join(', ')}.</More>
      </p>
    </Card>
  );
}
