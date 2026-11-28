import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import type { CaseRecord } from '../../shared/cases';
import { ContactPicker } from '../../shared/ContactPicker';
import { Badge, Button, Callout, Card, ConfirmDialog, EmptyState, Field, FieldRow, Select, Table, TextInput } from '../../ui';
import {
  addCaseContact,
  LIMITS,
  listCaseContacts,
  RELATIONSHIPS,
  RELATIONSHIP_LABELS,
  removeCaseContact,
  type CaseContact,
  type Relationship,
} from './repo';

const OPTIONS = RELATIONSHIPS.map((value) => ({ value, label: RELATIONSHIP_LABELS[value] }));

/** The case's "People" tab. */
export function PeopleTab({ record }: { record: CaseRecord }) {
  const [links, setLinks] = useState<CaseContact[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contactId, setContactId] = useState<number | null>(null);
  const [relationship, setRelationship] = useState<Relationship>('attorney');
  const [notes, setNotes] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [removing, setRemoving] = useState<CaseContact | null>(null);

  const load = useCallback(async () => {
    try {
      setLinks(await listCaseContacts(record.id));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [record.id]);

  useEffect(() => {
    setLinks(null);
    void load();
  }, [load]);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    if (contactId === null) {
      setAddError('Choose a person or organization to add.');
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      await addCaseContact({ caseId: record.id, contactId, relationship, notes });
      setContactId(null);
      setNotes('');
      setPickerKey((n) => n + 1);
      await load();
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  async function remove(link: CaseContact) {
    await removeCaseContact(link.id);
    await load();
  }

  return (
    <div className="contacts-people">
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The people on this case could not be loaded. {loadError}</p>
        </Callout>
      )}

      {links === null && loadError === null && <p className="muted">Loading…</p>}

      {links !== null && links.length === 0 && (
        <EmptyState title="No people on this case yet">
          Add the attorney, client, subject and witnesses here so you can see who is involved. Use the form below.
        </EmptyState>
      )}

      {links !== null && links.length > 0 && (
        <Table
          caption="People on this case"
          rows={links}
          rowKey={(link) => link.id}
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (link) => (
                <>
                  <Link to={`/contacts/${link.contactId}`} className="link">
                    {link.contactName}
                  </Link>
                  {link.organisationName !== null && <span className="muted"> · {link.organisationName}</span>}
                </>
              ),
            },
            { key: 'relationship', className: 'col-fit', header: 'Involved as', render: (link) => <Badge>{RELATIONSHIP_LABELS[link.relationship]}</Badge> },
            { key: 'contact', header: 'Email and phone', render: (link) => [link.email, link.phone].filter(Boolean).join(' · ') },
            { key: 'notes', header: 'Notes', render: (link) => link.notes },
            {
              key: 'remove',
              className: 'col-fit',
              header: <span className="visually-hidden">Actions</span>,
              render: (link) => (
                <Button variant="ghost" onClick={() => setRemoving(link)} aria-label={`Remove ${link.contactName} from this case`}>
                  Remove
                </Button>
              ),
            },
          ]}
        />
      )}

      <Card>
        <form className="form" onSubmit={(event) => void add(event)} noValidate>
          <h2>Add someone to this case</h2>
          {addError !== null && (
            <Callout tone="warning">
              <p>{addError}</p>
            </Callout>
          )}
          <ContactPicker
            key={pickerKey}
            label="Person or organization"
            value={contactId}
            onChange={(contact) => {
              setContactId(contact?.id ?? null);
              setAddError(null);
            }}
            allowCreate
          />
          <FieldRow>
            <Field label="Involved as">
              <Select value={relationship} onChange={(value) => setRelationship(value as Relationship)} options={OPTIONS} />
            </Field>
            <Field label="Notes">
              <TextInput value={notes} onChange={setNotes} maxLength={LIMITS.linkNotes + 50} />
            </Field>
          </FieldRow>
          <div className="actions">
            <Button variant="primary" type="submit" busy={adding} busyLabel="Adding…">
              Add to case
            </Button>
          </div>
        </form>
      </Card>

      <ConfirmDialog
        open={removing !== null}
        title="Remove from this case?"
        confirmLabel="Remove from case"
        destructive
        onConfirm={() => remove(removing as CaseContact)}
        onClose={() => setRemoving(null)}
      >
        <p>
          {removing?.contactName} is taken off this case as {removing ? RELATIONSHIP_LABELS[removing.relationship].toLowerCase() : ''}.
          Their contact record stays in your contact list.
        </p>
      </ConfirmDialog>
    </div>
  );
}
