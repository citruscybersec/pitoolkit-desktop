import { useEffect, useState, type ReactNode } from 'react';

import { navigate, useRoute } from '../../app/router';
import { formatDate } from '../../lib/format';
import { CASE_STATUS_LABELS, CASE_TYPE_LABELS, servicesText, type CaseRecord } from '../../shared/cases';
import { getContact, type Contact } from '../../shared/contacts';
import { Button, Card } from '../../ui';
import { CaseFolderCard } from './CaseFolderCard';
import { closedText, hasStructuredJurisdiction, openedText } from './caseRules';
import { EditCaseDialog } from './EditCaseDialog';

/** Every detail of the case, with an Edit action. */
export function OverviewTab({ record }: { record: CaseRecord }) {
  const [client, setClient] = useState<Contact | null>(null);
  const [clientError, setClientError] = useState(false);
  const [editing, setEditing] = useState(false);
  const { query } = useRoute();
  const askedToEdit = query.get('edit') === 'details';

  // `?edit=details` (from a "missing" list elsewhere) opens the Edit dialog on
  // arrival. The address is then put back as it was, in place, so the
  // dialog does not open again and back still returns to where the PI was.
  useEffect(() => {
    if (!askedToEdit) return;
    setEditing(true);
    navigate(`/cases/${record.id}/overview`, { replace: true });
  }, [askedToEdit, record.id]);

  useEffect(() => {
    setClient(null);
    setClientError(false);
    if (record.clientContactId === null) return;
    let cancelled = false;
    getContact(record.clientContactId)
      .then((contact) => {
        if (!cancelled) setClient(contact);
      })
      .catch((error: unknown) => {
        console.error('The case client could not be loaded.', error);
        if (!cancelled) setClientError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [record.clientContactId]);

  const notSet = <span className="muted">Not set</span>;
  const structuredJurisdiction = hasStructuredJurisdiction(record);

  let clientText = record.client || null;
  if (client) clientText = [client.name, client.organisationName].filter(Boolean).join(', ');
  else if (clientError) clientText = 'The client’s details could not be loaded.';

  const rows: [string, ReactNode][] = [
    ['Status', CASE_STATUS_LABELS[record.status]],
    ['Case type', record.caseType === 'not_set' ? notSet : CASE_TYPE_LABELS[record.caseType]],
    ['Services provided', record.services.length > 0 ? servicesText(record.services) : <span className="muted">None ticked</span>],
    ['Client', clientText ?? notSet],
    ['Client reference', record.clientReference || notSet],
    ...(structuredJurisdiction
      ? ([
          ['State', record.jurisState || notSet],
          ['County', record.jurisCounty || notSet],
          ['Court', record.jurisCourt || notSet],
        ] as [string, ReactNode][])
      : ([['Jurisdiction', record.jurisdiction || notSet]] as [string, ReactNode][])),
    ['Court case number', record.courtCaseNumber || notSet],
    ['Due date', record.dueDate ? formatDate(record.dueDate) : notSet],
    [openedText(record).label, openedText(record).date],
    ...(record.closedAt ? ([['Closed', closedText(record.closedAt)]] as [string, ReactNode][]) : []),
  ];

  return (
    <>
      <div className="section-header cases-overview-header">
        <h2>Case details</h2>
        <Button onClick={() => setEditing(true)}>Edit</Button>
      </div>
      <EditCaseDialog record={record} open={editing} onClose={() => setEditing(false)} />
      <Card>
        <dl className="cases-details">
          {rows.map(([label, value]) => (
            <div key={label} className="cases-detail">
              <dt className="caps">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {record.summary.trim() !== '' && (
          <div className="cases-summary">
            <h2 className="caps">Summary</h2>
            <p>{record.summary}</p>
          </div>
        )}
      </Card>
      <CaseFolderCard caseId={record.id} folder={record.folderPath} />
    </>
  );
}
