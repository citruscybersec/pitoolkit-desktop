// Choosing a contact: type to search, pick one, or add a new one in place.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

import { errorMessage } from '../lib/errors';
import { Button, Field, FieldRow, Select, TextInput } from '../ui';
import {
  CONTACT_KIND_LABELS,
  CONTACT_KINDS,
  createContact,
  getContact,
  contactLabels,
  listContacts,
  type Contact,
  type ContactKind,
} from './contacts';

const MAX_RESULTS = 8;

export interface ContactPickerProps {
  /** The label above the control, e.g. "Client". */
  label: string;
  /** The chosen contact's id, or `null`. */
  value: number | null;
  /** Called with the chosen (or newly created) contact, or `null` when cleared. */
  onChange: (contact: Contact | null) => void;
  /** Only offer contacts of this kind; a contact created here is of this kind. */
  kind?: ContactKind;
  /** Only offer clients; a contact created here is marked as a client. */
  clientsOnly?: boolean;
  /** Offer "Add … as a new contact". Default false. */
  allowCreate?: boolean;
  /** Contacts not to offer, e.g. ones already on the case. */
  excludeIds?: readonly number[];
  hint?: string;
  disabled?: boolean;
  placeholder?: string;
  /**
   * Told the text sitting in the search box with nothing chosen (empty when
   * there is none). Typed text is not a choice: a form that saves must check
   * this and say so, or the PI's typing is thrown away without a word.
   */
  onPendingText?: (text: string) => void;
}

function describe(contact: Contact): string {
  // The labels first: two contacts of the same name are often a subject and a records office.
  return [contactLabels(contact).join(', '), contact.organisationName, contact.role, contact.email].filter(Boolean).join(' · ');
}

export function ContactPicker({
  label,
  value,
  onChange,
  kind,
  clientsOnly = false,
  allowCreate = false,
  excludeIds,
  hint,
  disabled = false,
  placeholder = 'Type a name to search',
  onPendingText,
}: ContactPickerProps) {
  const id = useId();
  const inputId = `${id}-input`;
  const listId = `${id}-list`;
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;

  const [selected, setSelected] = useState<Contact | null>(null);
  const [selectedError, setSelectedError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // `query` is null until the first search returns, so an empty list is not
  // mistaken for "no contacts" while that search is still running.
  const [found, setFound] = useState<{ query: string | null; contacts: Contact[] }>({ query: null, contacts: [] });
  const [searchError, setSearchError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const excluded = excludeIds?.join(',') ?? '';

  // Show the chosen contact; load it when only its id is known.
  useEffect(() => {
    if (value === null) {
      setSelected(null);
      setSelectedError(null);
      return;
    }
    if (selected?.id === value) return;
    let cancelled = false;
    getContact(value)
      .then((contact) => {
        if (cancelled) return;
        setSelected(contact);
        setSelectedError(contact ? null : 'The chosen contact no longer exists. Choose another.');
      })
      .catch((error: unknown) => {
        if (!cancelled) setSelectedError(`The chosen contact could not be loaded. ${errorMessage(error)}`);
      });
    return () => {
      cancelled = true;
    };
    // `selected` is read only to skip reloading what is already shown, so it
    // is deliberately not a dependency.
  }, [value]);

  // Search as the PI types, a moment after they stop.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const skip = new Set(excluded === '' ? [] : excluded.split(',').map(Number));
      // Enough to fill the list after the excluded ones are taken out, not the whole table.
      listContacts({ search: query, kind, clientsOnly }, MAX_RESULTS + skip.size)
        .then((contacts) => {
          if (cancelled) return;
          setFound({ query, contacts: contacts.filter((contact) => !skip.has(contact.id)).slice(0, MAX_RESULTS) });
          setSearchError(null);
        })
        .catch((error: unknown) => {
          if (!cancelled) setSearchError(`Contacts could not be searched. ${errorMessage(error)}`);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, kind, clientsOnly, excluded]);

  // Results for an earlier query are never offered, so Enter cannot pick a
  // contact that does not match what is typed.
  const searching = found.query !== query;
  // Report text that was typed but not chosen. The callback is read through
  // a ref so a parent that passes a new function each render does not loop.
  const pendingListener = useRef(onPendingText);
  pendingListener.current = onPendingText;
  const pendingText = creating ? '' : query.trim();
  useEffect(() => {
    pendingListener.current?.(pendingText);
  }, [pendingText]);

  const results = searching ? [] : found.contacts;
  const canCreate = allowCreate && query.trim() !== '';
  const optionCount = results.length + (canCreate ? 1 : 0);

  const choose = (contact: Contact) => {
    setSelected(contact);
    setSelectedError(null);
    setChanging(false);
    setOpen(false);
    setQuery('');
    onChange(contact);
  };

  const startCreating = () => {
    setOpen(false);
    setCreating(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (optionCount === 0) return;
      setActive((current) => (current + (event.key === 'ArrowDown' ? 1 : -1) + optionCount) % optionCount);
    } else if (event.key === 'Enter') {
      // Never submit the surrounding form from here.
      event.preventDefault();
      if (!open) return;
      if (active < results.length) choose(results[active]);
      else if (canCreate) startCreating();
    } else if (event.key === 'Escape') {
      if (open) {
        // Close the list only, not a dialog this picker sits in.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      } else if (changing && selected) {
        event.stopPropagation();
        setChanging(false);
      }
    }
  };

  const showSearch = !creating && (selected === null || changing);

  return (
    <div className="field picker">
      <label id={labelId} htmlFor={showSearch ? inputId : undefined}>
        {label}
      </label>

      {selected !== null && !changing && !creating && (
        <div className="path-row picker-selected" role="group" aria-labelledby={labelId}>
          <span>
            <span className="picker-name">{selected.name}</span>
            {describe(selected) && <span className="muted"> {describe(selected)}</span>}
          </span>
          <span className="picker-actions">
            <Button
              disabled={disabled}
              onClick={() => {
                setChanging(true);
                setOpen(true);
                window.setTimeout(() => input.current?.focus(), 0);
              }}
            >
              Change
            </Button>
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setSelected(null);
                onChange(null);
              }}
            >
              Clear
            </Button>
          </span>
        </div>
      )}

      {showSearch && (
        <div className="picker-search">
          <input
            ref={input}
            id={inputId}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={open && optionCount > 0 ? `${id}-option-${active}` : undefined}
            aria-describedby={hint ? hintId : undefined}
            disabled={disabled}
            placeholder={placeholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
          />
          {open && (
            <ul className="picker-list" id={listId} role="listbox" aria-labelledby={labelId}>
              {searchError !== null && <li className="picker-message problem">{searchError}</li>}
              {searchError === null && searching && <li className="picker-message muted">Searching…</li>}
              {searchError === null && !searching && optionCount === 0 && (
                <li className="picker-message muted">
                  {query.trim() === '' ? 'No contacts yet.' : 'No contact matches.'}
                  {allowCreate && query.trim() === '' && ' Type a name to add one.'}
                </li>
              )}
              {results.map((contact, index) => (
                <li
                  key={contact.id}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className="picker-option"
                  // mousedown, not click, so the input does not lose focus first.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(contact);
                  }}
                  onMouseEnter={() => setActive(index)}
                >
                  <span className="picker-name">{contact.name}</span>
                  {describe(contact) && <span className="muted"> {describe(contact)}</span>}
                </li>
              ))}
              {canCreate && (
                <li
                  id={`${id}-option-${results.length}`}
                  role="option"
                  aria-selected={active === results.length}
                  className="picker-option picker-option-create"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    startCreating();
                  }}
                  onMouseEnter={() => setActive(results.length)}
                >
                  Add “{query.trim()}” as a new contact
                </li>
              )}
            </ul>
          )}
          {changing && (
            <Button variant="ghost" onClick={() => setChanging(false)}>
              Keep {selected?.name}
            </Button>
          )}
        </div>
      )}

      {creating && (
        <NewContactPanel
          initialName={query.trim()}
          kind={kind}
          clientsOnly={clientsOnly}
          onCreated={(contact) => {
            setCreating(false);
            choose(contact);
          }}
          onCancel={() => {
            setCreating(false);
            window.setTimeout(() => input.current?.focus(), 0);
          }}
        />
      )}

      {hint && (
        <p id={hintId} className="hint field-hint">
          {hint}
        </p>
      )}
      {selectedError !== null && (
        <p className="field-error" role="alert">
          {selectedError}
        </p>
      )}
    </div>
  );
}

function NewContactPanel(props: {
  initialName: string;
  kind?: ContactKind;
  clientsOnly: boolean;
  onCreated: (contact: Contact) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(props.initialName);
  const [kind, setKind] = useState<ContactKind>(props.kind ?? 'person');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLDivElement>(null);

  useEffect(() => {
    first.current?.querySelector('input')?.focus();
  }, []);

  const save = async () => {
    if (saving) return;
    if (name.trim() === '') {
      setError('Enter a name for the contact.');
      return;
    }
    // The same limits as the contact's own screen, so a contact made here can
    // always be opened and saved there.
    if (name.trim().length > 200) {
      setError('The name is too long. Keep it under 200 characters.');
      return;
    }
    if (email.trim().length > 200 || (email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) {
      setError('This does not look like an email address. Check it for typing mistakes, or leave it empty.');
      return;
    }
    if (phone.trim().length > 50) {
      setError('The phone number is too long. Keep it under 50 characters.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const contact = await createContact({
        name,
        kind,
        email,
        phone,
        ...(props.clientsOnly ? { isClient: true } : {}),
      });
      props.onCreated(contact);
    } catch (caught) {
      setError(`The contact could not be saved. ${errorMessage(caught)}`);
      setSaving(false);
    }
  };

  // This sits inside other forms, so Enter saves the contact rather than
  // submitting the outer form, and Escape cancels without closing a dialog.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onCancel();
    }
  };

  return (
    <div className="picker-create" role="group" aria-label="New contact" onKeyDown={onKeyDown}>
      <div ref={first}>
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} disabled={saving} />
        </Field>
      </div>
      {props.kind === undefined && (
        <Field label="Kind">
          <Select
            value={kind}
            onChange={(next) => setKind(next as ContactKind)}
            options={CONTACT_KINDS.map((k) => ({ value: k, label: CONTACT_KIND_LABELS[k] }))}
            disabled={saving}
          />
        </Field>
      )}
      <FieldRow>
        <Field label="Email">
          <TextInput type="email" value={email} onChange={setEmail} disabled={saving} />
        </Field>
        <Field label="Phone">
          <TextInput type="tel" value={phone} onChange={setPhone} disabled={saving} />
        </Field>
      </FieldRow>
      {props.clientsOnly && <p className="hint">The new contact is marked as a client.</p>}
      {error !== null && (
        <p className="callout callout-warning" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <Button variant="primary" busy={saving} busyLabel="Saving…" onClick={() => void save()}>
          Save contact
        </Button>
        <Button variant="ghost" onClick={props.onCancel} disabled={saving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
