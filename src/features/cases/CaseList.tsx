import { useCallback, useEffect, useRef, useState } from 'react';

import { getCaseListActions } from '../../app/registry';
import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { listCasePage, type CaseListRow, type CaseStatus } from '../../shared/cases';
import { CASE_STATUS_LABELS, CASE_TYPE_LABELS } from '../../shared/cases';
import {
  Badge,
  Button,
  ButtonLink,
  Callout,
  EmptyState,
  Field,
  PageHeader,
  Select,
  ShowMore,
  Table,
  TextInput,
  useShowMore,
} from '../../ui';

type StatusView = CaseStatus | 'all';

const STATUS_VIEWS: { value: StatusView; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All cases' },
];

export function CaseList() {
  const [cases, setCases] = useState<CaseListRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusView>('open');
  const [search, setSearch] = useState('');
  // Typing searches after a short pause, so each keystroke is not a query.
  const [appliedSearch, setAppliedSearch] = useState('');
  const latest = useRef(0);
  // The first 100 that match, then 100 more at a time: the list never draws thousands of rows.
  const { limit, more } = useShowMore(`${status} ${appliedSearch}`);

  useEffect(() => {
    const timer = setTimeout(() => setAppliedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const page = await listCasePage({ status, search: appliedSearch }, limit);
      if (request !== latest.current) return; // a newer search is already on its way
      setCases(page.rows);
      setTotal(page.total);
      setLoadError(null);
    } catch (error) {
      if (request !== latest.current) return;
      setLoadError(errorMessage(error));
    } finally {
      if (request === latest.current) setLoadingMore(false);
    }
  }, [status, appliedSearch, limit]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = status !== 'open' || appliedSearch.trim() !== '';

  const actions = (
    <div className="actions">
      {getCaseListActions().map((action) => (
        <ButtonLink key={action.path} to={action.path}>
          {action.label}
        </ButtonLink>
      ))}
      <ButtonLink to="/cases/existing">Add an existing case</ButtonLink>
      <ButtonLink to="/cases/new" variant="primary">
        New case
      </ButtonLink>
    </div>
  );

  return (
    <section>
      <PageHeader title="Cases" actions={actions} />

      <div className="cases-filters">
        <div className="cases-search">
          <Field label="Search" hint="By title, client or court case number.">
            <TextInput type="search" value={search} onChange={setSearch} maxLength={100} />
          </Field>
        </div>
        <Field label="Show">
          <Select value={status} onChange={(value) => setStatus(value as StatusView)} options={STATUS_VIEWS} />
        </Field>
      </div>

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The case list could not be loaded. {loadError}</p>
        </Callout>
      )}

      {cases === null && loadError === null && <p className="muted">Loading…</p>}

      {cases !== null && cases.length === 0 && filtered && (
        <EmptyState title="No cases match">
          {appliedSearch.trim() !== ''
            ? status === 'all'
              ? 'Nothing matches that search. Check the spelling, or search for fewer words.'
              : 'Nothing matches these filters. Check the spelling, or choose “All cases” to include closed and on-hold cases.'
            : status === 'all'
              ? 'There are no cases yet. Use “New case” when a request comes in, or “Add an existing case” for work that already has a folder.'
              : 'No cases have this status. Choose “All cases” to see every case.'}
        </EmptyState>
      )}

      {cases !== null && cases.length === 0 && !filtered && (
        <EmptyState
          title="No open cases"
          action={
            <ButtonLink to="/cases/new" variant="primary">
              New case
            </ButtonLink>
          }
        >
          Open a new case when a request comes in. Each case is linked to its own folder. For work that already has
          a folder, use “Add an existing case”. Closed cases are under “Show”.
        </EmptyState>
      )}

      {cases !== null && cases.length > 0 && (
        <Table
          caption="Cases"
          rows={cases}
          rowKey={(record) => record.id}
          columns={[
            {
              key: 'title',
              header: 'Case',
              render: (record) => (
                <Link to={`/cases/${record.id}`} className="link">
                  {record.title}
                </Link>
              ),
            },
            {
              key: 'client',
              header: 'Client',
              render: (record) => record.clientName || record.client || <span className="muted">Not set</span>,
            },
            { key: 'type', className: 'col-fit', header: 'Type', render: (record) => CASE_TYPE_LABELS[record.caseType] },
            {
              key: 'due',
              className: 'col-fit',
              header: 'Due date',
              render: (record) => (record.dueDate ? formatDate(record.dueDate) : <span className="muted">None</span>),
            },
            {
              key: 'status',
              className: 'col-fit',
              header: 'Status',
              render: (record) => (
                <Badge tone={record.status === 'open' ? 'accent' : 'neutral'}>{CASE_STATUS_LABELS[record.status]}</Badge>
              ),
            },
          ]}
        />
      )}
      {cases !== null && cases.length > 0 && (
        <ShowMore
          shown={cases.length}
          total={total}
          noun="cases"
          busy={loadingMore}
          onMore={() => {
            setLoadingMore(true);
            more();
          }}
        />
      )}
    </section>
  );
}
