// The "Create Word document" cards for the invoice screen, the service job
// screen and the surveillance session screen, so those features do not need
// to know how documents are made.

import { useState, type ReactNode } from 'react';

import { Checkbox } from '../../ui';
import { DocumentCreator } from './DocumentCreator';
import { prepareInvoice, prepareProofOfService, prepareSurveillanceLog } from './data';

/** On the invoice screen. Pass the loaded invoice as `refreshKey` so missing facts are re-checked after each change. */
export function InvoiceDocument({ invoiceId, refreshKey }: { invoiceId: number; refreshKey?: unknown }) {
  return (
    <div className="documents-on-screen">
      <DocumentCreator
        headingLevel={2}
        title="Word document"
        meta="The invoice as a Word file, saved into the case folder. You can change it in Word before you send it."
        prepare={() => prepareInvoice(invoiceId)}
        refreshKey={refreshKey}
      />
    </div>
  );
}

/**
 * The tick box offered whenever a proof of service or record of attempts is
 * made. The notes on an attempt can hold private remarks, and the document
 * goes to court. On by default, and never stored: the PI chooses each time.
 */
export function IncludeAttemptNotes({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <Checkbox
      label="Include the notes on each attempt"
      checked={checked}
      onChange={onChange}
      hint="Notes can hold private remarks. Untick to leave them out; each attempt’s date, time, address and outcome are always included."
    />
  );
}

/**
 * On the service job screen: a proof of service, or for a job not served, a
 * record of attempts. `includeNotes` is held by the screen, so its proof of
 * service summary follows the same choice.
 */
export function ProofOfServiceDocument({
  jobId,
  refreshKey,
  hideSummaryFacts = false,
  includeNotes,
  onIncludeNotesChange,
}: {
  jobId: number;
  refreshKey?: unknown;
  /** On the job screen, which lists the same facts in its proof of service checklist. */
  hideSummaryFacts?: boolean;
  includeNotes: boolean;
  onIncludeNotesChange: (includeNotes: boolean) => void;
}) {
  return (
    <div className="documents-on-screen">
      <DocumentCreator
        headingLevel={2}
        title="Word document"
        meta="A proof of service, or a record of attempts for a job that was not served, saved into the case folder."
        prepare={() => prepareProofOfService(jobId, { includeNotes })}
        refreshKey={refreshKey}
        hideSummaryFacts={hideSummaryFacts}
      >
        <IncludeAttemptNotes checked={includeNotes} onChange={onIncludeNotesChange} />
      </DocumentCreator>
    </div>
  );
}

/** A proof of service card with its own notes choice, for a list of jobs such as the Documents tab. */
export function ProofOfServiceCreator({ jobId, title, meta }: { jobId: number; title: ReactNode; meta?: ReactNode }) {
  const [includeNotes, setIncludeNotes] = useState(true);
  return (
    <DocumentCreator title={title} meta={meta} prepare={() => prepareProofOfService(jobId, { includeNotes })} hideSettingsFacts>
      <IncludeAttemptNotes checked={includeNotes} onChange={setIncludeNotes} />
    </DocumentCreator>
  );
}

/** On a surveillance session's screen: the surveillance log for that session. Pass the loaded session and entries as `refreshKey`. */
export function SurveillanceLogDocument({ caseId, sessionId, refreshKey }: { caseId: number; sessionId: number; refreshKey?: unknown }) {
  return (
    <div className="documents-on-screen">
      <DocumentCreator
        headingLevel={2}
        title="Word document"
        meta="This session’s surveillance log, saved into the case folder. For every session of the case, use the case’s Documents tab."
        prepare={() => prepareSurveillanceLog(caseId, sessionId)}
        refreshKey={refreshKey}
      />
    </div>
  );
}
