import { useCallback, useEffect, useState } from 'react';

import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import type { CaseRecord } from '../../shared/cases';
import { Button, Callout, EmptyState, Field, Select, ShowMore, Table, useShowMore } from '../../ui';
import { EvidenceDialog } from './EvidenceDialog';
import { EVIDENCE_KINDS, EVIDENCE_KIND_LABELS, listEvidence, type EvidenceKind, type EvidenceSummary } from './repo';

/** The case's evidence items, with a filter by kind. */
export function EvidenceTab({ record }: { record: CaseRecord }) {
  const [kind, setKind] = useState<EvidenceKind | 'all'>('all');
  const itemsShown = useShowMore(`${record.id} ${kind}`);
  const [items, setItems] = useState<EvidenceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await listEvidence(record.id, kind));
      setError(null);
    } catch (caught) {
      setItems(null);
      setError(errorMessage(caught));
    }
  }, [record.id, kind]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <div className="section-header">
        <h2>Evidence</h2>
        <Button variant="primary" onClick={() => setAdding(true)}>
          Add evidence
        </Button>
      </div>
      <div className="evidence-filter">
        <Field label="Show">
          <Select
            value={kind}
            onChange={(value) => setKind(value as EvidenceKind | 'all')}
            options={[{ value: 'all', label: 'All kinds' }, ...EVIDENCE_KINDS.map((value) => ({ value, label: EVIDENCE_KIND_LABELS[value] }))]}
          />
        </Field>
      </div>

      {error !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The evidence list could not be loaded. {error}</p>
        </Callout>
      )}

      {items !== null && items.length === 0 && kind === 'all' && (
        <EmptyState title="No evidence yet" action={<Button variant="primary" onClick={() => setAdding(true)}>Add evidence</Button>}>
          Evidence is what was collected on this case: social media searches, photos, video, documents and site surveys.
          Add the first item, then link the files that belong to it.
        </EmptyState>
      )}
      {items !== null && items.length === 0 && kind !== 'all' && (
        <p className="muted">No evidence of this kind on this case. Choose “All kinds” to see everything.</p>
      )}
      {items !== null && items.length > 0 && (
        <>
          <Table
            caption="Evidence"
            rows={items.slice(0, itemsShown.limit)}
            rowKey={(item) => item.id}
            columns={[
              {
                key: 'title',
                header: 'Title',
                render: (item) => (
                  <Link to={`/evidence/${item.id}`} className="link">
                    {item.title}
                  </Link>
                ),
              },
              { key: 'kind', className: 'col-fit', header: 'Kind', render: (item) => EVIDENCE_KIND_LABELS[item.kind] },
              { key: 'collected', className: 'col-fit', header: 'Collected', render: (item) => formatDateTime(item.collectedAt) || 'Not recorded' },
              { key: 'files', header: 'Files', numeric: true, render: (item) => item.fileCount },
            ]}
          />
          <ShowMore shown={Math.min(itemsShown.limit, items.length)} total={items.length} noun="evidence items" onMore={itemsShown.more} />
        </>
      )}

      <EvidenceDialog
        open={adding}
        onClose={() => setAdding(false)}
        caseId={record.id}
        item={null}
        onSaved={(item) => navigate(`/evidence/${item.id}`)}
      />
    </>
  );
}
