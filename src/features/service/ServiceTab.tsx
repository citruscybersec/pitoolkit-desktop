// The case's "Service" tab: its service jobs.

import { useCallback, useEffect, useState } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { arrivalKey, leaveArrivalNotice } from '../../shared/arrivalNotice';
import type { CaseRecord } from '../../shared/cases';
import { Button, Callout, EmptyState, Table } from '../../ui';
import { JobDialog } from './JobDialog';
import { DeadlineBadge, CourtDateLine, StatusBadge, documentsPreview } from './parts';
import { listJobsForCase, type ServiceJob } from './repo';

export function ServiceTab({ record }: { record: CaseRecord }) {
  const [jobs, setJobs] = useState<ServiceJob[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setJobs(await listJobsForCase(record.id));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [record.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const addButton = (
    <Button variant="primary" onClick={() => setAdding(true)}>
      Add service job
    </Button>
  );

  return (
    <>
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The service jobs could not be loaded. {loadError}</p>
        </Callout>
      )}

      {jobs === null && loadError === null && <p className="muted">Loading…</p>}

      {jobs !== null && jobs.length === 0 && (
        <EmptyState title="No service jobs yet" action={addButton}>
          A service job is one set of papers to serve on one person or business. Add one to record each attempt and
          the details of service.
        </EmptyState>
      )}

      {jobs !== null && jobs.length > 0 && (
        <>
          <div className="service-tab-header">
            <h2>Service jobs</h2>
            {addButton}
          </div>
          <Table
            caption="Service jobs on this case"
            rows={jobs}
            rowKey={(job) => job.id}
            columns={[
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
                key: 'deadline',
                header: 'Serve by',
                className: 'service-nowrap col-fit',
                render: (job) =>
                  <>
                    {job.deadline ? (
                      <span className="service-inline">
                        {formatDate(job.deadline)} <DeadlineBadge job={job} />
                      </span>
                    ) : (
                      <span className="muted">Not set</span>
                    )}
                    <CourtDateLine job={job} />
                  </>,
              },
              { key: 'status', className: 'col-fit', header: 'Status', render: (job) => <StatusBadge status={job.status} /> },
              { key: 'attempts', header: 'Attempts', numeric: true, render: (job) => job.attemptCount },
            ]}
          />
        </>
      )}

      <JobDialog
        open={adding}
        caseId={record.id}
        onClose={() => setAdding(false)}
        onSaved={(job) => {
          setAdding(false);
          if (job.warning !== undefined) leaveArrivalNotice(arrivalKey.job(job.id), job.warning);
          navigate(`/service/${job.id}`);
        }}
      />
    </>
  );
}
