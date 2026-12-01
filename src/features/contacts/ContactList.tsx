import { useCallback, useEffect, useState } from 'react';

import { Link, useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import {
  CONTACT_CATEGORIES,
  CONTACT_CATEGORY_LABELS,
  CONTACT_KIND_LABELS,
  contactLabels,
  listContactPage,
  type ContactCategory,
  type ContactFilter,
  type ContactListRow,
} from '../../shared/contacts';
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

/** A person's organization, as a link to it; nothing for anyone else. */
export function ContactOrganisation({ contact }: { contact: Pick<ContactListRow, 'organisationId' | 'organisationName'> }) {
  if (contact.organisationId === null || contact.organisationName === null) return null;
  return (
    <Link to={`/contacts/${contact.organisationId}`} className="link">
      {contact.organisationName}
    </Link>
  );
}

const SHOW_OPTIONS = [
  { value: 'all', label: 'Everyone' },
  { value: 'person', label: 'People' },
  { value: 'organisation', label: 'Organizations' },
];

// "Client" is the contact's own tick, offered here as one more category.
const CATEGORY_OPTIONS = [
  { value: 'all', label: 'Any category' },
  { value: 'client', label: 'Client' },
  ...CONTACT_CATEGORIES.map((value) => ({ value, label: CONTACT_CATEGORY_LABELS[value] })),
];

function filterFor(show: string, category: string, search: string): ContactFilter {
  const filter: ContactFilter = { search };
  if (show === 'person' || show === 'organisation') filter.kind = show;
  if (category === 'client') filter.clientsOnly = true;
  else if (category !== 'all') filter.category = category as ContactCategory;
  return filter;
}

export function ContactList() {
  const [search, setSearch] = useState('');
  // Typing searches after a short pause, so each keystroke is not a query.
  const [appliedSearch, setAppliedSearch] = useState('');
  const [show, setShow] = useState('all');
  // `/contacts?category=records_provider` opens the list already filtered.
  const { query } = useRoute();
  const askedCategory = CATEGORY_OPTIONS.find((option) => option.value === query.get('category'))?.value ?? 'all';
  const [category, setCategory] = useState(askedCategory);
  useEffect(() => setCategory(askedCategory), [askedCategory]);
  const [contacts, setContacts] = useState<ContactListRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  // The first 100 that match, then 100 more at a time.
  const { limit, more } = useShowMore(`${show} ${category} ${appliedSearch}`);

  const filtering = appliedSearch.trim() !== '' || show !== 'all' || category !== 'all';

  useEffect(() => {
    const timer = setTimeout(() => setAppliedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let current = true;
    listContactPage(filterFor(show, category, appliedSearch), limit)
      .then((page) => {
        if (!current) return;
        setContacts(page.rows);
        setTotal(page.total);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (current) setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (current) setLoadingMore(false);
      });
    return () => {
      current = false;
    };
  }, [appliedSearch, show, category, limit, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <section>
      <PageHeader
        title="Contacts"
        actions={
          <ButtonLink to="/contacts/new" variant="primary">
            New contact
          </ButtonLink>
        }
      />

      <div className="contacts-filters">
        <Field label="Search" hint="Name, organization, role, email or phone">
          <TextInput type="search" value={search} onChange={setSearch} />
        </Field>
        <Field label="Show">
          <Select value={show} onChange={setShow} options={SHOW_OPTIONS} />
        </Field>
        <Field label="Category">
          <Select value={category} onChange={setCategory} options={CATEGORY_OPTIONS} />
        </Field>
      </div>

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={retry}>Try again</Button>}>
          <p>The contact list could not be loaded. {loadError}</p>
        </Callout>
      )}

      {contacts === null && loadError === null && <p className="muted">Loading…</p>}

      {contacts !== null && contacts.length === 0 && !filtering && (
        <EmptyState
          title="No contacts yet"
          action={
            <ButtonLink to="/contacts/new" variant="primary">
              New contact
            </ButtonLink>
          }
        >
          Contacts are the attorneys, law firms, subjects and witnesses you work with. Add the first one, then link them to cases.
        </EmptyState>
      )}

      {contacts !== null && contacts.length === 0 && filtering && (
        <EmptyState title="No contacts match">
          Nothing matches what you typed or chose. Check the spelling, or choose Everyone and Any category to see the whole list.
        </EmptyState>
      )}

      {contacts !== null && contacts.length > 0 && (
        <Table
          caption="Contacts"
          rows={contacts}
          rowKey={(contact) => contact.id}
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (contact) => (
                <>
                  <Link to={`/contacts/${contact.id}`} className="link">
                    {contact.name}
                  </Link>{' '}
                  {contact.kind === 'organisation' && <Badge>{CONTACT_KIND_LABELS.organisation}</Badge>}
                  {contactLabels(contact).length > 0 && (
                    <span className="contacts-labels">
                      {contactLabels(contact).map((text) => (
                        <Badge key={text} tone={text === 'Client' ? 'accent' : 'neutral'}>
                          {text}
                        </Badge>
                      ))}
                    </span>
                  )}
                </>
              ),
            },
            {
              key: 'organisation',
              header: 'Organization',
              render: (contact) => <ContactOrganisation contact={contact} />,
            },
            { key: 'role', className: 'col-fit', header: 'Role', render: (contact) => contact.role },
            { key: 'email', header: 'Email', render: (contact) => contact.email },
            { key: 'phone', className: 'col-fit', header: 'Phone', render: (contact) => contact.phone },
          ]}
        />
      )}
      {contacts !== null && contacts.length > 0 && (
        <ShowMore
          shown={contacts.length}
          total={total}
          noun="contacts"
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
