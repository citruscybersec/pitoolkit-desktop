import { useCallback, useEffect, useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { CONTACT_KIND_LABELS, listContacts, type Contact, type ContactFilter } from '../../shared/contacts';
import { Badge, Button, ButtonLink, Callout, EmptyState, Field, PageHeader, Select, Table, TextInput } from '../../ui';

/** A person's organization, as a link to it; nothing for anyone else. */
export function ContactOrganisation({ contact }: { contact: Pick<Contact, 'organisationId' | 'organisationName'> }) {
  if (contact.organisationId === null || contact.organisationName === null) return null;
  return (
    <Link to={`/contacts/${contact.organisationId}`} className="link">
      {contact.organisationName}
    </Link>
  );
}

const SHOW_OPTIONS = [
  { value: 'all', label: 'Everyone' },
  { value: 'clients', label: 'Clients' },
  { value: 'person', label: 'People' },
  { value: 'organisation', label: 'Organizations' },
];

function filterFor(show: string, search: string): ContactFilter {
  const filter: ContactFilter = { search };
  if (show === 'clients') filter.clientsOnly = true;
  if (show === 'person' || show === 'organisation') filter.kind = show;
  return filter;
}

export function ContactList() {
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('all');
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const filtering = search.trim() !== '' || show !== 'all';

  useEffect(() => {
    let current = true;
    listContacts(filterFor(show, search))
      .then((rows) => {
        if (!current) return;
        setContacts(rows);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (current) setLoadError(errorMessage(error));
      });
    return () => {
      current = false;
    };
  }, [search, show, attempt]);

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
          Nothing matches what you typed or chose. Check the spelling, or choose Everyone to see the whole list.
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
                  {contact.kind === 'organisation' && <Badge>{CONTACT_KIND_LABELS.organisation}</Badge>}{' '}
                  {contact.isClient && <Badge tone="accent">Client</Badge>}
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
    </section>
  );
}
