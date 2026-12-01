// The sidebar's "Service" screen: every open job on every case.

import { useCallback, useEffect, useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate, todayIso } from '../../lib/format';
import { Button, ButtonLink, Callout, EmptyState, PageHeader, Table } from '../../ui';
import { DeadlineBadge, CourtDateLine, documentsPreview } from './parts';
import { listOpenJobs, type ServiceJob } from './repo';

export function ServiceList() {
  const [jobs, setJobs] = useState<ServiceJob[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setJobs(await listOpenJobs());
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const today = todayIso();
  const overdue = jobs?.filter((job) => job.deadline !== null && job.deadline < today).length ?? 0;
  const meta =
    jobs === null || jobs.length === 0
      ? undefined
      : `${jobs.length} open ${jobs.length === 1 ? 'job' : 'jobs'}${overdue > 0 ? `, ${overdue} overdue` : ''}. Soonest serve-by date first. Jobs on closed cases are not listed here; they stay on the case’s Service tab.`;

  return (
    <section>
      <PageHeader title="Service" meta={meta} />

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The open service jobs could not be loaded. {loadError}</p>
        </Callout>
      )}

      {jobs === null && loadError === null && <p className="muted">Loading…</p>}

      {jobs !== null && jobs.length === 0 && (
        <EmptyState title="No open service jobs" action={<ButtonLink to="/cases">Go to cases</ButtonLink>}>
          Papers still to be served are listed here, soonest serve-by date first. Jobs on closed cases are left out. To add
          a job, open a case and use its Service tab.
        </EmptyState>
      )}

      {jobs !== null && jobs.length > 0 && (
        <Table
          caption="Open service jobs, soonest serve-by date first"
          rows={jobs}
          rowKey={(job) => job.id}
          rowClassName={(job) => (job.deadline !== null && job.deadline < today ? 'service-overdue' : undefined)}
          columns={[
            {
              key: 'deadline',
              header: 'Serve by',
              className: 'service-nowrap col-fit',
              render: (job) =>
                <>
                  {job.deadline ? (
                    <span className="service-inline">
                      {formatDate(job.deadline)} <DeadlineBadge job={job} today={today} />
                    </span>
                  ) : (
                    <span className="muted">Not set</span>
                  )}
                  <CourtDateLine job={job} />
                </>,
            },
            {
              key: 'recipient',
              header: 'Recipient',
              render: (job) => (
                <Link to={`/service/${job.id}`} className="link">
                  {job.recipientName}
                </Link>
              ),
            },
            {
              key: 'documents',
              header: 'Documents',
              render: (job) => documentsPreview(job.documents) || <span className="muted">Not set</span>,
            },
            {
              key: 'case',
              header: 'Case',
              render: (job) => (
                <Link to={`/cases/${job.caseId}/service`} className="link">
                  {job.caseTitle}
                </Link>
              ),
            },
            { key: 'attempts', header: 'Attempts', numeric: true, render: (job) => job.attemptCount },
          ]}
        />
      )}
    </section>
  );
}
