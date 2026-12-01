import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';

import { Link, navigate, useRoute } from '../../app/router';
import { errorMessage, saveFailureMessage } from '../../lib/errors';
import { openWebAddress, webAddressFor } from '../../lib/web';
import { arrivalKey, leaveArrivalNotice, useArrivalNotice } from '../../shared/arrivalNotice';
import { ChoiceList } from '../../shared/ChoiceList';
import {
  CONTACT_CATEGORIES,
  CONTACT_CATEGORY_LABELS,
  CONTACT_KIND_LABELS,
  contactLabels,
  deleteContact,
  getContact,
  type Contact,
} from '../../shared/contacts';
import { ContactPicker } from '../../shared/ContactPicker';
import {
  Button,
  ButtonLink,
  Callout,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Field,
  FieldRow,
  PageHeader,
  Table,
  TextArea,
  TextInput,
} from '../../ui';
import {
  addPersonPath,
  contactProblems,
  LIMITS,
  listCasesForContact,
  listPeopleOfOrganisation,
  presetOrganisationId,
  saveContact,
  type ContactCase,
  type ContactValues,
  type Person,
} from './repo';

/** `/contacts/new` and `/contacts/:id`. */
export function ContactScreen({ contactId }: { contactId: string | null }) {
  // "Add a person here" on an organization opens /contacts/new?organisation=<id>.
  const preset = presetOrganisationId(useRoute().query.get('organisation'));
  const id = contactId === null ? null : /^\d+$/.test(contactId) ? Number(contactId) : -1;
  const [state, setState] = useState<
    { state: 'loading' } | { state: 'missing' } | { state: 'error'; message: string } | { state: 'ready'; contact: Contact | null }
  >({ state: 'loading' });

  const load = useCallback(async () => {
    if (id === null) {
      setState({ state: 'ready', contact: null });
      return;
    }
    if (id < 0) {
      setState({ state: 'missing' });
      return;
    }
    try {
      const contact = await getContact(id);
      setState(contact ? { state: 'ready', contact } : { state: 'missing' });
    } catch (error) {
      setState({ state: 'error', message: errorMessage(error) });
    }
  }, [id]);

  useEffect(() => {
    setState({ state: 'loading' });
    void load();
  }, [load]);

  const back = { to: '/contacts', label: 'Contacts' };

  if (state.state === 'loading') {
    return (
      <section>
        <PageHeader title="Contact" back={back} />
        <p className="muted">Loading…</p>
      </section>
    );
  }
  if (state.state === 'missing') {
    return (
      <section>
        <PageHeader title="Contact not found" back={back} />
        <EmptyState title="This contact is not in the list">
          It may have been deleted. Go back to the contact list to find who you need.
        </EmptyState>
      </section>
    );
  }
  if (state.state === 'error') {
    return (
      <section>
        <PageHeader title="Contact" back={back} />
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The contact could not be loaded. {state.message}</p>
        </Callout>
      </section>
    );
  }
  return (
    <ContactEditor
      key={state.contact?.id ?? `new-${preset ?? ''}`}
      contact={state.contact}
      organisationId={state.contact ? null : preset}
      onSaved={() => void load()}
    />
  );
}

/** One line for each kind, said where the kind is chosen. */
const KIND_CHOICES: { kind: ContactValues['kind']; label: string; hint: string }[] = [
  { kind: 'person', label: 'A person', hint: 'One individual, such as an attorney, a paralegal, a witness or a subject.' },
  {
    kind: 'organisation',
    label: 'An organization',
    hint: 'A law firm, company or agency. The people who work there are listed on its page.',
  },
];

const CATEGORY_OPTIONS = CONTACT_CATEGORIES.map((value) => ({ value, label: CONTACT_CATEGORY_LABELS[value] }));

function toValues(contact: Contact | null, organisationId: number | null = null): ContactValues {
  return contact
    ? {
        kind: contact.kind,
        name: contact.name,
        organisationId: contact.organisationId,
        role: contact.role,
        email: contact.email,
        phone: contact.phone,
        address: contact.address,
        notes: contact.notes,
        website: contact.website,
        isClient: contact.isClient,
        categories: contact.categories,
      }
    : {
        kind: 'person',
        name: '',
        organisationId,
        role: '',
        email: '',
        phone: '',
        address: '',
        notes: '',
        website: '',
        isClient: false,
        categories: [],
      };
}

function ContactEditor({
  contact,
  organisationId: presetOrganisation = null,
  onSaved,
}: {
  contact: Contact | null;
  /** For a new contact: the organization it starts linked to. */
  organisationId?: number | null;
  onSaved: () => void;
}) {
  const [values, setValues] = useState<ContactValues>(() => toValues(contact, presetOrganisation));
  const kindName = useId();
  const [problems, setProblems] = useState<ReturnType<typeof contactProblems>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [cases, setCases] = useState<ContactCase[] | null>(null);
  const [relatedError, setRelatedError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Text typed in the Organization box but not chosen from its list.
  const [organisationTyped, setOrganisationTyped] = useState('');
  const [websiteProblem, setWebsiteProblem] = useState<string | null>(null);
  // Guards against a second submit before the first has re-rendered the form.
  const submitting = useRef(false);

  const id = contact?.id ?? null;
  // Left by the form that added this contact, when part of it was not saved.
  const [arrivalWarning, dismissArrivalWarning] = useArrivalNotice(id === null ? null : arrivalKey.contact(id));
  const isOrganisation = contact?.kind === 'organisation';

  useEffect(() => {
    if (id === null) return;
    let current = true;
    setRelatedError(null);
    Promise.all([isOrganisation ? listPeopleOfOrganisation(id) : Promise.resolve([] as Person[]), listCasesForContact(id)])
      .then(([p, c]) => {
        if (!current) return;
        setPeople(p);
        setCases(c);
      })
      .catch((error: unknown) => {
        if (current) setRelatedError(errorMessage(error));
      });
    return () => {
      current = false;
    };
  }, [id, isOrganisation, attempt, contact?.updatedAt]);

  const set = <K extends keyof ContactValues>(key: K, value: ContactValues[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || submitting.current) return;
    const toSave: ContactValues = { ...values, organisationId: values.kind === 'organisation' ? null : values.organisationId };
    const found = contactProblems(toSave, id, people?.length ?? 0);
    if (values.kind === 'person' && organisationTyped !== '' && !found.organisationId) {
      found.organisationId = `“${organisationTyped}” is typed in the box but not chosen, so it would not be saved. Choose it from the list, choose “Add … as a new contact”, or clear the box.`;
    }
    setProblems(found);
    if (Object.keys(found).length > 0) {
      setSaveError(null);
      return;
    }
    submitting.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveContact(id, toSave);
      if (id === null) {
        if (result.warning !== undefined) leaveArrivalNotice(arrivalKey.contact(result.id), result.warning);
        navigate(`/contacts/${result.id}`, { replace: true });
      } else {
        setSaved(true);
        onSaved();
      }
    } catch (error) {
      setSaveError(saveFailureMessage('The contact was not saved.', error));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  async function remove() {
    if (id === null) return;
    await deleteContact(id);
    navigate('/contacts', { replace: true });
  }

  const title = contact ? contact.name : 'New contact';
  // The saved website, not what is being typed: the link opens what is on record.
  const savedWebsite = contact && webAddressFor(contact.website) !== null ? contact.website : null;

  async function openWebsite() {
    if (savedWebsite === null) return;
    setWebsiteProblem(null);
    try {
      await openWebAddress(savedWebsite);
    } catch (error) {
      setWebsiteProblem(`The website could not be opened. ${errorMessage(error)}`);
    }
  }

  return (
    <section className={contact ? undefined : 'readable'}>
      <PageHeader
        title={title}
        meta={contact === null ? undefined : <ContactMeta contact={contact} />}
        back={{ to: '/contacts', label: 'Contacts' }}
      />

      {arrivalWarning !== null && (
        <Callout tone="warning" action={<Button variant="ghost" onClick={dismissArrivalWarning}>Dismiss</Button>}>
          <p>{arrivalWarning}</p>
        </Callout>
      )}

      {id !== null && isOrganisation && people !== null && (
        <div className="contacts-people-here">
          <div className="section-header">
            <h2>People at this organization</h2>
            {people.length > 0 && <ButtonLink to={addPersonPath(id)}>Add a person here</ButtonLink>}
          </div>
          {people.length === 0 ? (
            <EmptyState title="No people yet" action={<ButtonLink to={addPersonPath(id)}>Add a person here</ButtonLink>}>
              The people who work here, such as its attorneys and paralegals, are listed here. Add the first one.
            </EmptyState>
          ) : (
            <Table
              caption={`People at ${contact?.name ?? 'this organization'}`}
              rows={people}
              rowKey={(person) => person.id}
              columns={[
                {
                  key: 'name',
                  header: 'Name',
                  render: (person) => (
                    <Link to={`/contacts/${person.id}`} className="link">
                      {person.name}
                    </Link>
                  ),
                },
                { key: 'role', header: 'Role', render: (person) => person.role },
                { key: 'email', header: 'Email', render: (person) => person.email },
                { key: 'phone', className: 'col-fit', header: 'Phone', render: (person) => person.phone },
              ]}
            />
          )}
        </div>
      )}

      <form className="card form contacts-form" onSubmit={(event) => void submit(event)} noValidate>
        {saveError !== null && (
          <Callout tone="warning">
            <p>{saveError}</p>
          </Callout>
        )}
        <fieldset className="field contacts-kind">
          <legend>This contact is</legend>
          {KIND_CHOICES.map((choice) => (
            <div key={choice.kind}>
              <label className="choice">
                <input
                  type="radio"
                  name={kindName}
                  checked={values.kind === choice.kind}
                  onChange={() => set('kind', choice.kind)}
                  aria-describedby={`${kindName}-${choice.kind}`}
                />
                <span>{choice.label}</span>
              </label>
              <p className="hint contacts-kind-hint" id={`${kindName}-${choice.kind}`}>
                {choice.hint}
              </p>
            </div>
          ))}
          {problems.kind && (
            <p className="problem" role="alert">
              {problems.kind}
            </p>
          )}
        </fieldset>
        <Field label="Name" required error={problems.name ?? null}>
          <TextInput value={values.name} onChange={(name) => set('name', name)} maxLength={LIMITS.name + 50} autoFocus={id === null} />
        </Field>
        {values.kind === 'person' && (
          <ContactPicker
            label="Organization they work for"
            hint="The law firm or company. They are then listed on its page, under People at this organization."
            kind="organisation"
            allowCreate
            excludeIds={id === null ? undefined : [id]}
            value={values.organisationId}
            onChange={(organisation) => set('organisationId', organisation?.id ?? null)}
            onPendingText={setOrganisationTyped}
          />
        )}
        {problems.organisationId && (
          <p className="problem" role="alert">
            {problems.organisationId}
          </p>
        )}
        <FieldRow>
          <Field label="Role" hint="For example attorney, paralegal or witness" error={problems.role ?? null}>
            <TextInput value={values.role} onChange={(role) => set('role', role)} maxLength={LIMITS.role + 50} />
          </Field>
          <Field label="Email" error={problems.email ?? null}>
            <TextInput type="email" value={values.email} onChange={(email) => set('email', email)} maxLength={LIMITS.email + 50} />
          </Field>
          <Field label="Phone" error={problems.phone ?? null}>
            <TextInput type="tel" value={values.phone} onChange={(phone) => set('phone', phone)} maxLength={LIMITS.phone + 50} />
          </Field>
        </FieldRow>
        <Field label="Address" error={problems.address ?? null}>
          <TextArea rows={3} value={values.address} onChange={(address) => set('address', address)} />
        </Field>
        <Field
          label="Website"
          error={problems.website ?? null}
          hint={
            savedWebsite !== null ? (
              <button type="button" className="link" onClick={() => void openWebsite()}>
                Open {savedWebsite} in your browser
              </button>
            ) : (
              'For example, www.example.com.'
            )
          }
        >
          <TextInput type="url" value={values.website} onChange={(website) => set('website', website)} maxLength={LIMITS.website + 50} />
        </Field>
        {websiteProblem !== null && (
          <p className="problem" role="alert">
            {websiteProblem}
          </p>
        )}
        <ChoiceList
          legend="Categories"
          options={CATEGORY_OPTIONS}
          value={values.categories}
          onChange={(categories) => set('categories', categories)}
          hint="Tick all that apply. The contact list can be filtered by them."
        />
        <Field label="Notes" error={problems.notes ?? null}>
          <TextArea value={values.notes} onChange={(notes) => set('notes', notes)} />
        </Field>
        <Checkbox
          label="Is a client"
          hint="Clients can be chosen as the main client of a case."
          checked={values.isClient}
          onChange={(isClient) => set('isClient', isClient)}
        />
        <div className="actions">
          <Button variant="primary" type="submit" busy={saving} busyLabel="Saving…">
            {id === null ? 'Add contact' : 'Save changes'}
          </Button>
          {id === null && (
            <Button variant="ghost" onClick={() => navigate('/contacts', { replace: true })}>
              Cancel
            </Button>
          )}
          {id !== null && (
            <Button variant="danger" onClick={() => setDeleting(true)}>
              Delete contact
            </Button>
          )}
          {saved && (
            <span role="status" className="muted">
              Saved.
            </span>
          )}
        </div>
      </form>

      {id !== null && relatedError !== null && (
        <Callout tone="warning" action={<Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
          <p>The people and cases for this contact could not be loaded. {relatedError}</p>
        </Callout>
      )}

      {id !== null && cases !== null && (
        <div className="contacts-related">
          <h2>Cases</h2>
          {cases.length === 0 ? (
            <EmptyState title="Not on any case yet">
              Add this contact from the People tab of a case, and the case will be listed here.
            </EmptyState>
          ) : (
            <Table
              caption={`Cases for ${contact?.name ?? 'this contact'}`}
              rows={cases}
              rowKey={(row) => row.id}
              columns={[
                {
                  key: 'title',
                  header: 'Case',
                  render: (row) => (
                    <Link to={`/cases/${row.id}`} className="link">
                      {row.title}
                    </Link>
                  ),
                },
                { key: 'involvement', header: 'Involved as', render: (row) => row.involvement.join(', ') },
                { key: 'status', className: 'col-fit', header: 'Status', render: (row) => row.statusLabel },
              ]}
            />
          )}
        </div>
      )}

      <ConfirmDialog
        open={deleting}
        title="Delete this contact?"
        confirmLabel="Delete contact"
        destructive
        onConfirm={remove}
        onClose={() => setDeleting(false)}
      >
        <p>
          {contact?.name} is removed from every case they are on, and is no longer the main client of any case. The cases
          themselves stay, and so do any people who belong to this contact. This cannot be undone.
        </p>
        <p>
          Invoices, service jobs and client updates that were linked to this contact keep what was typed on them but lose
          the link. If a draft invoice was billed to this contact, check its “Bill to” afterwards.
        </p>
      </ConfirmDialog>
    </section>
  );
}

/**
 * The line under a contact's name: "Person at" its organization, as a link, or
 * its kind, then its labels (Client and its categories).
 */
function ContactMeta({ contact }: { contact: Contact }) {
  const labels = contactLabels(contact).join(', ');
  const worksAt = contact.kind === 'person' && contact.organisationId !== null && contact.organisationName;
  return (
    <>
      {worksAt ? (
        <>
          Person at{' '}
          <Link to={`/contacts/${contact.organisationId}`} className="link">
            {contact.organisationName}
          </Link>
        </>
      ) : (
        CONTACT_KIND_LABELS[contact.kind]
      )}
      {labels !== '' && ` · ${labels}`}
    </>
  );
}
