// Small pieces shared by the service screens.

import type { ReactNode } from 'react';

import { Link } from '../../app/router';
import { formatDate, todayIso } from '../../lib/format';
import { Badge, type BadgeTone } from '../../ui';
import type { ServiceJob } from './repo';
import { SERVICE_STATUS_LABELS, type ServiceRecordInput, type ServiceStatus } from './rules';

const STATUS_TONES: Record<ServiceStatus, BadgeTone> = {
  open: 'accent',
  served: 'success',
  not_served: 'warning',
  cancelled: 'neutral',
};

export function StatusBadge({ status }: { status: ServiceStatus }) {
  return <Badge tone={STATUS_TONES[status]}>{SERVICE_STATUS_LABELS[status]}</Badge>;
}

/** "Overdue" or "Due today" for an open job; nothing otherwise. */
export function DeadlineBadge({ job, today = todayIso() }: { job: Pick<ServiceJob, 'status' | 'deadline'>; today?: string }) {
  if (job.status !== 'open' || job.deadline === null) return null;
  if (job.deadline < today) return <Badge tone="danger">Overdue</Badge>;
  if (job.deadline === today) return <Badge tone="warning">Due today</Badge>;
  return null;
}

/**
 * A job's row in a list opens the job when clicked anywhere: give the row
 * `JOB_ROW_CLASS` and put `JobLink` in it. The link is the row's one way in
 * by keyboard (Tab to it, Enter); its area covers the row, and other links in
 * the row sit above it, so they still open what they name.
 */
export const JOB_ROW_CLASS = 'service-row-link';

/** The recipient's name, as the link that opens the job. */
export function JobLink({ job }: { job: Pick<ServiceJob, 'id' | 'recipientName'> }) {
  return (
    <Link to={`/service/${job.id}`} className="link service-row-open">
      {job.recipientName}
    </Link>
  );
}

/** A job's court date, as a quiet second line under its serve-by date in a list; nothing when it has none. */
export function CourtDateLine({ job }: { job: Pick<ServiceJob, 'courtDate'> }) {
  if (job.courtDate === null) return null;
  return <span className="service-court-date">Court date {formatDate(job.courtDate)}</span>;
}

/** Text that may run over several lines, shown with its line breaks and spacing as typed. */
export function Typed({ value, empty = 'Not recorded' }: { value: string | null; empty?: string }) {
  if (value === null || value.trim() === '') return <span className="muted">{empty}</span>;
  return <span className="service-typed">{value}</span>;
}

export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="service-details">
      {rows.map(([label, value]) => (
        <div key={label} className="service-detail">
          <dt className="caps">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The service record a job already holds, for the form to start from. Defaults the address to the job's address. */
export function recordFromJob(job: ServiceJob): ServiceRecordInput {
  return {
    servedAt: job.servedAt ?? '',
    servedTo: job.servedTo,
    servedRelationship: job.servedRelationship,
    servedMethod: job.servedMethod,
    servedAddress: job.servedAddress !== '' ? job.servedAddress : job.serviceAddress,
    servedDescription: job.servedDescription,
  };
}

/** The first line of the documents, for a list. */
export function documentsPreview(documents: string): string {
  const first = documents.split(/\r\n|\r|\n/).find((text) => text.trim() !== '') ?? '';
  const more = documents.split(/\r\n|\r|\n/).filter((text) => text.trim() !== '').length > 1;
  return more ? `${first} …` : first;
}
