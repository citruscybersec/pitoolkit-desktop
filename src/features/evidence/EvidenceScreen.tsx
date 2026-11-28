import { useCallback, useEffect, useState } from 'react';

import { navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { openFolder } from '../../lib/files';
import { formatDate, formatDateTime } from '../../lib/format';
import { getCase, type CaseRecord } from '../../shared/cases';
import { Button, Callout, Card, ConfirmDialog, PageHeader } from '../../ui';
import { EvidenceDialog } from './EvidenceDialog';
import { EvidenceFiles } from './EvidenceFiles';
import { deleteEvidence, EVIDENCE_KIND_LABELS, getEvidence, listSessionOptions, type EvidenceItem } from './repo';

type Loaded =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'missing' }
  | { state: 'ready'; item: EvidenceItem; record: CaseRecord | null; caseError: string | null; sessionText: string };

/** `/evidence/:evidenceId`: every detail of one item, its files, and the ways to change them. */
export function EvidenceScreen({ evidenceId }: { evidenceId: string }) {
  const id = /^\d+$/.test(evidenceId) ? Number(evidenceId) : null;
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [folderMessage, setFolderMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (id === null) {
      setLoaded({ state: 'missing' });
      return;
    }
    try {
      const item = await getEvidence(id);
      if (!item) {
        setLoaded({ state: 'missing' });
        return;
      }
      let record: CaseRecord | null = null;
      let caseError: string | null = null;
      try {
        record = await getCase(item.caseId);
      } catch (error) {
        caseError = errorMessage(error);
      }
      let sessionText = '';
      if (item.surveillanceSessionId !== null) {
        const sessions = await listSessionOptions(item.caseId).catch(() => []);
        const found = sessions.find((session) => session.id === item.surveillanceSessionId);
        sessionText = found
          ? [formatDate(found.sessionDate), found.subject].filter((part) => part !== '').join(' · ')
          : 'A surveillance session that could not be found';
      }
      setLoaded({ state: 'ready', item, record, caseError, sessionText });
    } catch (error) {
      setLoaded({ state: 'error', message: errorMessage(error) });
    }
  }, [id]);

  useEffect(() => {
    setLoaded({ state: 'loading' });
    void load();
  }, [load]);

  if (loaded.state === 'loading') {
    return (
      <section>
        <p className="muted">Loading evidence…</p>
      </section>
    );
  }
  if (loaded.state === 'error') {
    return (
      <section>
        <PageHeader title="Evidence" back={{ to: '/cases', label: 'All cases' }} />
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The evidence could not be loaded. {loaded.message}</p>
        </Callout>
      </section>
    );
  }
  if (loaded.state === 'missing') {
    return (
      <section>
        <PageHeader title="Evidence not found" back={{ to: '/cases', label: 'All cases' }} />
        <p>This evidence item no longer exists. It may have been deleted.</p>
      </section>
    );
  }

  const { item, record, caseError, sessionText } = loaded;
  const backTo = `/cases/${item.caseId}/evidence`;

  async function open() {
    if (!record) return;
    setFolderMessage(null);
    try {
      await openFolder(record.folderPath);
    } catch (error) {
      setFolderMessage(errorMessage(error));
    }
  }

  const detail = (label: string, value: string) => (
    <div className="evidence-detail">
      <dt className="caps">{label}</dt>
      <dd>{value !== '' ? value : <span className="muted">Not recorded</span>}</dd>
    </div>
  );

  return (
    <section>
      <PageHeader
        title={item.title}
        meta={`${EVIDENCE_KIND_LABELS[item.kind]}${record ? ` · ${record.title}` : ''}`}
        back={{ to: backTo, label: 'Evidence on this case' }}
        actions={
          <>
            <Button onClick={() => setEditing(true)}>Edit</Button>
            <Button onClick={() => void open()} disabled={!record}>
              Open folder
            </Button>
            <Button variant="danger" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </>
        }
      />
      {folderMessage !== null && (
        <Callout tone="warning">
          <p>{folderMessage}</p>
        </Callout>
      )}

      <Card>
        <dl className="evidence-details">
          {detail('Collected', formatDateTime(item.collectedAt))}
          {detail('Location', item.location)}
          {detail('Source', item.source)}
          {detail('Surveillance session', sessionText)}
        </dl>
        <div className="evidence-detail">
          <div className="caps">Description</div>
          <p className="evidence-text">{item.description !== '' ? item.description : <span className="muted">Not recorded</span>}</p>
        </div>
        {item.kind === 'site_survey' && (
          <dl className="evidence-details evidence-survey-details">
            {detail('Lighting', item.siteLighting)}
            {detail('Traffic pattern', item.siteTraffic)}
            {detail('Measurements', item.siteMeasurements)}
          </dl>
        )}
      </Card>

      {record ? (
        <EvidenceFiles evidenceId={item.id} caseId={record.id} folderPath={record.folderPath} />
      ) : (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>
            The case could not be loaded, so its files cannot be shown. The details above are unaffected.{' '}
            {caseError ?? ''}
          </p>
        </Callout>
      )}

      <EvidenceDialog open={editing} onClose={() => setEditing(false)} caseId={item.caseId} item={item} onSaved={() => void load()} />

      <ConfirmDialog
        open={deleting}
        title="Delete this evidence item?"
        confirmLabel="Delete evidence"
        destructive
        onConfirm={async () => {
          await deleteEvidence(item.id);
          navigate(backTo, { replace: true });
        }}
        onClose={() => setDeleting(false)}
      >
        The record of “{item.title}” and its file links are removed. The files stay in the case folder, unchanged.
      </ConfirmDialog>
    </section>
  );
}
