import { useCallback, useEffect, useState } from 'react';

import { ErrorBoundary } from '../../app/ErrorBoundary';
import { getAllCaseTabs, getCaseTabs } from '../../app/registry';
import { SectionOffNote } from '../../app/SectionOff';
import { Link, navigate } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { arrivalKey, useArrivalNotice } from '../../shared/arrivalNotice';
import { CASE_STATUS_LABELS, getCase, subscribeToCaseChanges, type CaseRecord } from '../../shared/cases';
import { getContact } from '../../shared/contacts';
import { Button, Callout, PageHeader, Tabs } from '../../ui';
import { jurisdictionText, openedText } from './caseRules';

/** `/cases/:caseId` opens the case's first tab whose section is on: Overview. */
export function CaseRedirect({ caseId }: { caseId: string }) {
  useEffect(() => {
    const first = getCaseTabs()[0];
    navigate(`/cases/${encodeURIComponent(caseId)}/${first ? first.id : 'overview'}`, { replace: true });
  }, [caseId]);
  return null;
}

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'missing' } | { state: 'ready'; record: CaseRecord; clientName: string };

export function CaseScreen({ caseId, tabId }: { caseId: string; tabId: string }) {
  const id = /^\d+$/.test(caseId) ? Number(caseId) : null;
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  // Left by the form that created this case, when part of it was not saved.
  const [arrivalWarning, dismissArrivalWarning] = useArrivalNotice(id === null ? null : arrivalKey.case(id));

  const load = useCallback(async () => {
    if (id === null) {
      setLoaded({ state: 'missing' });
      return;
    }
    try {
      const record = await getCase(id);
      if (!record) {
        setLoaded({ state: 'missing' });
        return;
      }
      // The client's name is a detail for the header; failing to read it must not hide the case.
      const contact = record.clientContactId !== null ? await getContact(record.clientContactId).catch(() => null) : null;
      setLoaded({ state: 'ready', record, clientName: contact?.name ?? record.client });
    } catch (error) {
      setLoaded({ state: 'error', message: errorMessage(error) });
    }
  }, [id]);

  useEffect(() => {
    setLoaded({ state: 'loading' });
    void load();
    // A tab that edits the case (through updateCase) refreshes the header.
    return subscribeToCaseChanges((changed) => {
      if (changed === id) void load();
    });
  }, [id, load]);

  const back = { to: '/cases', label: 'All cases' };

  if (loaded.state === 'loading') {
    return (
      <section>
        <p className="muted">Loading case…</p>
      </section>
    );
  }
  if (loaded.state === 'error') {
    return (
      <section>
        <PageHeader title="Case" back={back} />
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The case could not be loaded. {loaded.message}</p>
        </Callout>
      </section>
    );
  }
  if (loaded.state === 'missing') {
    return (
      <section>
        <PageHeader title="Case not found" back={back} />
        <p>There is no case with this number. It may have been opened from an old link.</p>
      </section>
    );
  }

  const { record, clientName } = loaded;
  const tabs = getCaseTabs();
  const tab = tabs.find((candidate) => candidate.id === tabId);
  // A tab of a section that is off: reached from an old link or a step back.
  const offSection = tab ? undefined : getAllCaseTabs().find((candidate) => candidate.id === tabId)?.section;
  const opened = openedText(record);
  // A case that is not open says so first: it is easy to add work to a closed case without noticing.
  const meta = [
    record.status === 'open' ? '' : CASE_STATUS_LABELS[record.status],
    clientName,
    jurisdictionText(record),
    `${opened.label} ${opened.date}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');

  return (
    <section>
      <PageHeader title={record.title} meta={meta} back={back} />
      {arrivalWarning !== null && (
        <Callout tone="warning" action={<Button variant="ghost" onClick={dismissArrivalWarning}>Dismiss</Button>}>
          <p>{arrivalWarning}</p>
        </Callout>
      )}
      <Tabs
        label="Case sections"
        tabs={tabs.map(({ id: tid, label }) => ({ id: tid, label }))}
        current={tabId}
        hrefFor={(tid) => `/cases/${record.id}/${tid}`}
      />
      <div className="cases-tab-panel">
        {tab ? (
          <ErrorBoundary key={`${record.id}/${tab.id}`} what={`The ${tab.label} section`}>
            {tab.render({ record })}
          </ErrorBoundary>
        ) : offSection !== undefined ? (
          <SectionOffNote section={offSection} />
        ) : (
          <p>
            This case has no section called “{tabId}”.{' '}
            <Link to={`/cases/${record.id}/${tabs[0]?.id ?? 'overview'}`} className="link">
              Go to {tabs[0]?.label ?? 'Overview'}
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}
