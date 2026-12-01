// One service job: its details, attempts, outcome and proof of service summary.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import { INVESTIGATOR_NAME, LICENSE_NUMBER, getSetting } from '../../lib/settings';
import { arrivalKey, useArrivalNotice } from '../../shared/arrivalNotice';
import { getCase, type CaseRecord } from '../../shared/cases';
import { getContact } from '../../shared/contacts';
import { ProofOfServiceDocument } from '../documents';
import { Badge, Button, Callout, Card, ConfirmDialog, EmptyState, More, PageHeader, Table } from '../../ui';
import { AttemptDialog } from './AttemptDialog';
import { CloseJobDialog } from './CloseJobDialog';
import { JobDialog } from './JobDialog';
import { DeadlineBadge, Details, StatusBadge, Typed, recordFromJob } from './parts';
import { ProofSummaryCard } from './ProofSummaryCard';
import { RecordServiceDialog } from './RecordServiceDialog';
import {
  ServiceJobMissingError,
  deleteAttempt,
  deleteJob,
  getJob,
  listAttempts,
  reopenJob,
  type ServiceAttempt,
  type ServiceJob,
} from './repo';
import {
  ATTEMPT_OUTCOME_LABELS,
  SERVICE_METHOD_LABELS,
  allowedActions,
  carryOverFromAttempt,
  type ServiceRecordInput,
} from './rules';
import { proofChecklist } from './checklist';
import { ProofChecklist } from './ProofChecklist';
import { buildProofSummary } from './summary';

interface Ready {
  state: 'ready';
  job: ServiceJob;
  attempts: ServiceAttempt[];
  caseRecord: CaseRecord | null;
  caseError: string | null;
  investigatorName: string | null;
  licenseNumber: string | null;
  settingsError: string | null;
  contactName: string | null;
}

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'missing' } | Ready;

type RecordForm = { initial: ServiceRecordInput; carriedFrom?: number } | null;

async function loadSettings() {
  try {
    const [investigatorName, licenseNumber] = await Promise.all([getSetting(INVESTIGATOR_NAME), getSetting(LICENSE_NUMBER)]);
    return { investigatorName, licenseNumber, settingsError: null };
  } catch (error) {
    return { investigatorName: null, licenseNumber: null, settingsError: errorMessage(error) };
  }
}

export function JobScreen({ jobId }: { jobId: string }) {
  const id = /^\d+$/.test(jobId) && Number(jobId) > 0 ? Number(jobId) : null;
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Left by the form that added this job, when part of it was not saved.
  const [arrivalWarning, dismissArrivalWarning] = useArrivalNotice(id === null ? null : arrivalKey.job(id));

  const [editingJob, setEditingJob] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [attemptForm, setAttemptForm] = useState<{ attempt?: ServiceAttempt } | null>(null);
  const [deletingAttempt, setDeletingAttempt] = useState<ServiceAttempt | null>(null);
  const [recordForm, setRecordForm] = useState<RecordForm>(null);
  const [closeMode, setCloseMode] = useState<'not_served' | 'cancelled' | null>(null);
  const [confirmReopen, setConfirmReopen] = useState(false);
  // Whether the notes on each attempt go into the summary and the Word document. Chosen each time; never stored.
  const [chosenNotes, setIncludeNotes] = useState(true);
  // The Word document is Documents' and the fee is Billing's; each shows only while its section is on.
  const documents = useSectionOn('documents');
  const billing = useSectionOn('billing');
  // The choice to leave attempt notes out is made beside the Word document, so without it they are in.
  const includeNotes = chosenNotes || !documents;

  const load = useCallback(async () => {
    if (id === null) {
      setLoaded({ state: 'missing' });
      return;
    }
    try {
      const job = await getJob(id);
      if (!job) {
        setLoaded({ state: 'missing' });
        return;
      }
      const [attempts, caseResult, settings, contactName] = await Promise.all([
        listAttempts(id),
        getCase(job.caseId).then(
          (record) => ({ record, error: null as string | null }),
          (error: unknown) => ({ record: null, error: errorMessage(error) }),
        ),
        loadSettings(),
        // The contact's name is a detail; failing to read it must not hide the job.
        job.recipientContactId === null
          ? Promise.resolve(null)
          : getContact(job.recipientContactId).then(
              (contact) => contact?.name ?? null,
              () => null,
            ),
      ]);
      setLoaded({
        state: 'ready',
        job,
        attempts,
        caseRecord: caseResult.record,
        caseError: caseResult.error,
        contactName,
        ...settings,
      });
    } catch (error) {
      setLoaded({ state: 'error', message: errorMessage(error) });
    }
  }, [id]);

  useEffect(() => {
    setLoaded({ state: 'loading' });
    void load();
  }, [load]);

  const closeDialogs = () => {
    setEditingJob(false);
    setConfirmDelete(false);
    setAttemptForm(null);
    setDeletingAttempt(null);
    setRecordForm(null);
    setCloseMode(null);
    setConfirmReopen(false);
  };

  /** The job was deleted while this screen was open. */
  const jobGone = useCallback(() => {
    closeDialogs();
    setLoaded({ state: 'missing' });
  }, []);

  /** For actions run from a ConfirmDialog: a deleted job closes the screen, anything else stays in the dialog. */
  const guard = useCallback(
    async (action: () => Promise<void>) => {
      try {
        await action();
      } catch (error) {
        if (error instanceof ServiceJobMissingError) {
          jobGone();
          return;
        }
        throw error;
      }
    },
    [jobGone],
  );

  const summary = useMemo(() => {
    if (loaded.state !== 'ready' || loaded.caseRecord === null) return null;
    return buildProofSummary({
      job: loaded.job,
      attempts: loaded.attempts,
      caseRecord: loaded.caseRecord,
      investigatorName: loaded.investigatorName,
      licenseNumber: loaded.licenseNumber,
      includeAttemptNotes: includeNotes,
    });
  }, [loaded, includeNotes]);

  if (loaded.state === 'loading') {
    return (
      <section>
        <p className="muted">Loading service job…</p>
      </section>
    );
  }
  if (loaded.state === 'error') {
    return (
      <section>
        <PageHeader title="Service job" back={{ to: '/service', label: 'Service of process' }} />
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The service job could not be loaded. {loaded.message}</p>
        </Callout>
      </section>
    );
  }
  if (loaded.state === 'missing') {
    return (
      <section>
        <PageHeader title="Service job not found" back={{ to: '/service', label: 'Service of process' }} />
        <p>
          This service job no longer exists. It may have been deleted, or opened from an old link. Open jobs are listed
          under <Link to="/service" className="link">Service of process</Link>.
        </p>
      </section>
    );
  }

  const { job, attempts } = loaded;
  const actions = allowedActions(job.status);
  const caseTab = `/cases/${job.caseId}/service`;

  const afterChange = (message: string | null) => {
    closeDialogs();
    setActionError(null);
    setNotice(message);
    void load();
  };

  const openRecordService = () => {
    let initial = recordFromJob(job);
    let carriedFrom: number | undefined;
    if (job.servedAt === null) {
      const servedAttempt = [...attempts].reverse().find((attempt) => attempt.outcome === 'served');
      if (servedAttempt) {
        initial = carryOverFromAttempt(servedAttempt, initial);
        carriedFrom = servedAttempt.number;
      }
    }
    setNotice(null);
    setRecordForm({ initial, carriedFrom });
  };

  const checklist = summary ? proofChecklist(summary.gaps, job) : [];
  // An attempt can be saved as "Served" and the service form then cancelled.
  // The job stays open, and without a word it would sit on the list and go overdue.
  const servedAttempt = attempts.find((candidate) => candidate.outcome === 'served');
  const checklistActions = {
    factCount: summary?.gaps.length ?? 0,
    onEditJob: () => setEditingJob(true),
    onRecordService: openRecordService,
    onEditAttempt: (attemptNumber: number) => {
      const attempt = attempts.find((candidate) => candidate.number === attemptNumber);
      if (attempt) setAttemptForm({ attempt });
    },
  };

  const detailRows: [string, ReactNode][] = [
    ['Recipient', <Typed key="r" value={job.recipientName} />],
    ...(job.recipientContactId !== null
      ? ([['Linked contact', loaded.contactName ?? <span className="muted">Could not be read</span>]] as [string, ReactNode][])
      : []),
    ['Documents to serve', <Typed key="d" value={job.documents} empty="Not set" />],
    ['Service address', <Typed key="a" value={job.serviceAddress} empty="Not set" />],
    [
      'Serve by',
      job.deadline ? (
        <span className="service-inline">
          {formatDate(job.deadline)} <DeadlineBadge job={job} />
        </span>
      ) : (
        <span className="muted">Not set</span>
      ),
    ],
    ['Court date', job.courtDate ? formatDate(job.courtDate) : <span className="muted">Not set</span>],
    ...(billing
      ? ([
          [
            'Flat fee',
            <span key="f" className="service-inline">
              {formatMoney(job.feeCents)}
              {job.invoiceId !== null && (
                <Badge tone="success">{job.invoiceNumber ? `On invoice ${job.invoiceNumber}` : 'On an invoice'}</Badge>
              )}
            </span>,
          ],
          [
            'Extra fees',
            job.extraFees.length === 0 ? (
              <span key="x" className="muted">None</span>
            ) : (
              <span key="x">
                {job.extraFees.map((fee) => (
                  <span key={fee.id} className="service-extra-fee">
                    {fee.name}: {formatMoney(fee.amountCents)}
                  </span>
                ))}
                <span className="service-extra-fee service-extra-total">
                  Fee and extra fees: {formatMoney(job.feeCents + job.extraFees.reduce((sum, fee) => sum + fee.amountCents, 0))}
                </span>
              </span>
            ),
          ],
          [
            'Costs',
            <span key="c">
              <Link to={`/cases/${job.caseId}/billing?cost-for=${encodeURIComponent(job.recipientName)}`} className="link">
                Record a cost for this case
              </Link>
              <span className="service-extra-fee muted">
                Such as ordering documents or paying for records. It is saved as an expense on the case.
              </span>
            </span>,
          ],
        ] as [string, ReactNode][])
      : []),
    ['Instructions from the client', <Typed key="i" value={job.instructions} empty="None" />],
  ];

  const serviceRows: [string, ReactNode][] = [
    ['Date and time served', job.servedAt ? formatDateTime(job.servedAt) : <span className="muted">Not recorded</span>],
    ['Method', job.servedMethod ? SERVICE_METHOD_LABELS[job.servedMethod] : <span className="muted">Not recorded</span>],
    ['Person served', <Typed key="t" value={job.servedTo} />],
    ['Relationship to the recipient', <Typed key="rel" value={job.servedRelationship} />],
    ['Address where served', <Typed key="sa" value={job.servedAddress} />],
    ['Description of the person served', <Typed key="desc" value={job.servedDescription} />],
  ];

  const meta = (
    <>
      Service job on <Link to={caseTab} className="link">{job.caseTitle}</Link>
    </>
  );

  return (
    <section>
      <PageHeader
        title={job.recipientName}
        meta={meta}
        back={{ to: caseTab, label: job.caseTitle }}
        actions={
          <>
            <span className="service-header-status">
              <StatusBadge status={job.status} />
            </span>
            <Button onClick={() => setEditingJob(true)}>Edit job</Button>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              Delete job
            </Button>
          </>
        }
      />

      {arrivalWarning !== null && (
        <Callout tone="warning" action={<Button variant="ghost" onClick={dismissArrivalWarning}>Dismiss</Button>}>
          <p>{arrivalWarning}</p>
        </Callout>
      )}
      {notice !== null && (
        <Callout tone="info" action={<Button variant="ghost" onClick={() => setNotice(null)}>Dismiss</Button>}>
          <p>{notice}</p>
        </Callout>
      )}
      {actionError !== null && (
        <Callout tone="warning" action={<Button variant="ghost" onClick={() => setActionError(null)}>Dismiss</Button>}>
          <p>{actionError}</p>
        </Callout>
      )}

      <Card>
        <Details rows={detailRows} />
      </Card>

      <Card className="service-outcome">
        <div className="service-card-header">
          <h2>
            {job.status === 'served' && 'Service'}
            {job.status === 'open' && 'Not yet served'}
            {job.status === 'not_served' && 'Not served'}
            {job.status === 'cancelled' && 'Cancelled'}
          </h2>
          <div className="actions">
            {actions.recordService && (
              <Button variant="primary" onClick={openRecordService}>
                Record service
              </Button>
            )}
            {actions.editService && <Button onClick={openRecordService}>Edit service details</Button>}
            {actions.markNotServed && <Button onClick={() => setCloseMode('not_served')}>Mark as not served</Button>}
            {actions.cancel && <Button onClick={() => setCloseMode('cancelled')}>Cancel job</Button>}
            {actions.reopen && <Button onClick={() => setConfirmReopen(true)}>Reopen job</Button>}
          </div>
        </div>
        {job.status === 'open' && (
          <p className="muted service-flush">
            Add each attempt below. When the papers are served, record service here or add an attempt with the outcome
            “Served”.
          </p>
        )}
        {job.status === 'served' && <Details rows={serviceRows} />}
        {job.status === 'not_served' && (
          <Details rows={[['Efforts made to serve', <Typed key="n" value={job.outcomeNotes} />]]} />
        )}
        {job.status === 'cancelled' && (
          <Details rows={[['Reason', <Typed key="n" value={job.outcomeNotes} empty="None given" />]]} />
        )}
      </Card>

      <div className="section-header">
        <h2>Attempts</h2>
        <Button
          variant={job.status === 'open' ? 'primary' : 'secondary'}
          onClick={() => {
            setNotice(null);
            setAttemptForm({});
          }}
        >
          Add attempt
        </Button>
      </div>
      <div className="service-attempts">
        {attempts.length === 0 ? (
          <EmptyState title="No attempts yet">
            Record each visit, with its date, time, address and what happened. The list is what you rely on when you
            write the proof of service.
          </EmptyState>
        ) : (
          <Table
            caption="Attempts, oldest first"
            rows={attempts}
            rowKey={(attempt) => attempt.id}
            columns={[
              { key: 'number', header: 'No.', numeric: true, render: (attempt) => attempt.number },
              {
                key: 'when',
                header: 'Date and time',
                className: 'service-nowrap col-fit',
                render: (attempt) => formatDateTime(attempt.attemptedAt),
              },
              { key: 'address', header: 'Address', render: (attempt) => <Typed value={attempt.address} /> },
              { key: 'outcome', className: 'col-fit', header: 'Outcome', render: (attempt) => ATTEMPT_OUTCOME_LABELS[attempt.outcome] },
              { key: 'notes', header: 'Notes', render: (attempt) => <Typed value={attempt.notes} empty="" /> },
              {
                key: 'actions',
                className: 'col-fit',
                header: <span className="visually-hidden">Actions</span>,
                render: (attempt) => (
                  <div className="actions service-row-actions">
                    <Button variant="ghost" onClick={() => setAttemptForm({ attempt })} aria-label={`Edit attempt ${attempt.number}`}>
                      Edit
                    </Button>
                    <Button variant="ghost" onClick={() => setDeletingAttempt(attempt)} aria-label={`Delete attempt ${attempt.number}`}>
                      Delete
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>

      <div className="service-summary-area">
        {summary !== null ? (
          <>
            {job.status === 'open' && servedAttempt !== undefined && (
              <Callout tone="warning" action={<Button onClick={openRecordService}>Record service</Button>}>
                <p>
                  Attempt {servedAttempt.number} is marked “Served”, but the service has not been recorded, so this job is
                  still open.
                  <More>
                    It counts as not yet served until you record the service. If the papers were not served after all, edit
                    that attempt.
                  </More>
                </p>
              </Callout>
            )}
            {job.status === 'open' && <ProofChecklist mode="open" items={checklist} {...checklistActions} />}
            {/* A new job has nothing to summarise yet; the checklist above says what is needed. */}
            {(job.status !== 'open' || attempts.length > 0) && (
              <ProofSummaryCard
                summary={summary}
                notesLeftOut={!includeNotes && attempts.some((attempt) => attempt.notes.trim() !== '')}
                settingsError={loaded.settingsError}
                missing={job.status !== 'open' && <ProofChecklist mode="closed" items={checklist} {...checklistActions} />}
              />
            )}
            {job.status === 'open' && attempts.length === 0 && loaded.settingsError !== null && (
              <Callout tone="warning">
                <p>Your name and license number could not be read from Settings. {loaded.settingsError}</p>
              </Callout>
            )}
          </>
        ) : (
          <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
            <p>
              The proof of service summary needs the case’s court details, and the case could not be read.{' '}
              {loaded.caseError ?? 'The case no longer exists.'}
            </p>
          </Callout>
        )}
      </div>

      {documents && (
        <ProofOfServiceDocument
          jobId={job.id}
          refreshKey={loaded}
          hideSummaryFacts
          includeNotes={includeNotes}
          onIncludeNotesChange={setIncludeNotes}
        />
      )}

      <JobDialog
        open={editingJob}
        caseId={job.caseId}
        job={job}
        onClose={() => setEditingJob(false)}
        onSaved={() => afterChange('The job’s details were saved.')}
        onMissing={jobGone}
      />

      {attemptForm !== null && (
        <AttemptDialog
          open
          job={job}
          attempt={attemptForm.attempt}
          onClose={() => setAttemptForm(null)}
          onJobMissing={jobGone}
          onAttemptMissing={(message) => {
            afterChange(null);
            setActionError(message);
          }}
          onSaved={(saved) => {
            const adding = attemptForm.attempt === undefined;
            if (adding && saved.outcome === 'served' && job.status === 'open') {
              // Straight into the service form, with the attempt's time and address.
              setAttemptForm(null);
              setRecordForm({ initial: carryOverFromAttempt(saved, recordFromJob(job)), carriedFrom: saved.number });
              void load();
              return;
            }
            afterChange(adding ? `Attempt ${saved.number} was added.` : `Attempt ${saved.number} was saved.`);
          }}
        />
      )}

      {recordForm !== null && (
        <RecordServiceDialog
          open
          job={job}
          initial={recordForm.initial}
          carriedFrom={recordForm.carriedFrom}
          onClose={() => setRecordForm(null)}
          onJobMissing={jobGone}
          onSaved={() => afterChange(job.status === 'served' ? 'The service details were saved.' : 'Service was recorded. The job is now marked as served.')}
        />
      )}

      <CloseJobDialog
        mode={closeMode}
        job={job}
        onClose={() => setCloseMode(null)}
        onJobMissing={jobGone}
        onSaved={(saved) => afterChange(saved.status === 'not_served' ? 'The job is marked as not served.' : 'The job was cancelled.')}
      />

      <ConfirmDialog
        open={confirmReopen}
        title="Reopen this job?"
        confirmLabel="Reopen job"
        onConfirm={() =>
          guard(async () => {
            await reopenJob(job.id);
            afterChange('The job is open again.');
          })
        }
        onClose={() => setConfirmReopen(false)}
      >
        The job goes back to open and appears in the list of open jobs. Everything recorded so far is kept, including the
        attempts{job.status === 'served' ? ' and the service details, which fill the form if you record service again' : ''}.
      </ConfirmDialog>

      <ConfirmDialog
        open={deletingAttempt !== null}
        title={deletingAttempt ? `Delete attempt ${deletingAttempt.number}?` : 'Delete attempt?'}
        confirmLabel="Delete attempt"
        destructive
        onConfirm={() =>
          guard(async () => {
            if (!deletingAttempt) return;
            await deleteAttempt(deletingAttempt.id);
            afterChange(`Attempt ${deletingAttempt.number} was deleted. The other attempts have been renumbered.`);
          })
        }
        onClose={() => setDeletingAttempt(null)}
      >
        {deletingAttempt
          ? `The attempt on ${formatDateTime(deletingAttempt.attemptedAt)} is removed from the record. This cannot be undone.`
          : ''}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this service job?"
        confirmLabel="Delete job"
        destructive
        onConfirm={async () => {
          await deleteJob(job.id);
          setConfirmDelete(false);
          navigate(caseTab, { replace: true });
        }}
        onClose={() => setConfirmDelete(false)}
      >
        {attempts.length === 0
          ? 'The job is removed.'
          : `The job and ${attempts.length === 1 ? 'its attempt are' : `all ${attempts.length} of its attempts are`} removed.`}{' '}
        The case and its files stay. This cannot be undone. If the papers could not be served, mark the job as not served
        instead, so the record is kept.
      </ConfirmDialog>
    </section>
  );
}
