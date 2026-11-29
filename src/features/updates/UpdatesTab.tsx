import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatDate, formatDateTime, nowLocalIso, todayIso } from '../../lib/format';
import type { CaseRecord } from '../../shared/cases';
import { getContact } from '../../shared/contacts';
import { ContactPicker } from '../../shared/ContactPicker';
import {
  Badge,
  Button,
  Callout,
  Card,
  ConfirmDialog,
  DateInput,
  DateTimeInput,
  Dialog,
  EmptyState,
  Field,
  FieldRow,
  Select,
  Table,
  TextArea,
  TextInput,
  ShowMore,
  useShowMore,
} from '../../ui';
import {
  hasProblems,
  latestUpdate,
  MAX_RECIPIENT_LENGTH,
  MAX_SUMMARY_LENGTH,
  UPDATE_METHOD_LABELS,
  UPDATE_METHODS,
  updateProblems,
  type ClientUpdate,
  type UpdateMethod,
  type UpdateProblems,
} from './logic';
import { createUpdate, deleteUpdate, listUpdates, updateUpdate } from './repo';

const METHOD_OPTIONS = UPDATE_METHODS.map((value) => ({ value, label: UPDATE_METHOD_LABELS[value] }));

/** The log of what the client was told, newest first, with the next update due. */
export function UpdatesTab({ record }: { record: CaseRecord }) {
  const updatesShown = useShowMore(record.id);
  const [updates, setUpdates] = useState<ClientUpdate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ editing: ClientUpdate | null } | null>(null);
  const [deleting, setDeleting] = useState<ClientUpdate | null>(null);

  const load = useCallback(async () => {
    try {
      setUpdates(await listUpdates(record.id));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [record.id]);

  useEffect(() => {
    setUpdates(null);
    void load();
  }, [load]);

  const latest = updates ? latestUpdate(updates) : null;
  const nextDue = latest?.nextUpdateDue ?? null;
  const overdue = nextDue !== null && nextDue < todayIso();
  // The same rule as the query behind Today and the calendar (`listUpdateDueEvents` in repo.ts): only a closed case is left out.
  const caseIsClosed = record.status === 'closed';

  return (
    <div className="updates-tab">
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The updates could not be loaded. {loadError}</p>
        </Callout>
      )}
      {actionError !== null && (
        <Callout tone="warning">
          <p>{actionError}</p>
        </Callout>
      )}

      {updates !== null && (
        <Card className="updates-summary">
          <div>
            <h2 className="caps">Client last updated</h2>
            <p>
              {latest ? (
                <>
                  {formatDateTime(latest.sentAt)}
                  {latest.recipient !== '' && <span className="muted"> to {latest.recipient}</span>}
                </>
              ) : (
                <span className="muted">The client has not been updated yet</span>
              )}
            </p>
          </div>
          <div>
            <h2 className="caps">Next update due</h2>
            <p>
              {nextDue ? formatDate(nextDue) : <span className="muted">No update promised</span>}{' '}
              {overdue && <Badge tone="danger">Overdue</Badge>}
            </p>
            {nextDue !== null && caseIsClosed && (
              <p className="hint">
                This case is closed, so this date is not shown on the calendar or Today.
              </p>
            )}
          </div>
        </Card>
      )}

      <div className="section-header">
        <h2>Updates</h2>
        <Button variant="primary" onClick={() => setDialog({ editing: null })}>
          Add update
        </Button>
      </div>

      {updates === null && loadError === null && <p className="muted">Loading…</p>}

      {updates !== null && updates.length === 0 && (
        <EmptyState
          title="No updates yet"
          action={
            <Button variant="primary" onClick={() => setDialog({ editing: null })}>
              Add update
            </Button>
          }
        >
          This is a record of what the client has been told and when. Add an update each time you contact the client, and
          say when the next one is due.
        </EmptyState>
      )}

      {updates !== null && updates.length > 0 && (
        <>
          <Table
            caption="Client updates, newest first"
            rows={updates.slice(0, updatesShown.limit)}
            rowKey={(update) => update.id}
            columns={[
              { key: 'when', className: 'col-fit', header: 'When', render: (u) => formatDateTime(u.sentAt) },
              { key: 'to', header: 'To', render: (u) => u.recipient || <span className="muted">Not recorded</span> },
              { key: 'how', className: 'col-fit', header: 'How', render: (u) => UPDATE_METHOD_LABELS[u.method] },
              { key: 'summary', header: 'Summary', className: 'updates-summary-cell', render: (u) => u.summary },
              {
                key: 'next',
                className: 'col-fit',
                header: 'Next update due',
                render: (u) => (u.nextUpdateDue ? formatDate(u.nextUpdateDue) : <span className="muted">None</span>),
              },
              {
                key: 'actions',
                className: 'col-fit',
                header: <span className="visually-hidden">Actions</span>,
                render: (u) => (
                  <div className="actions">
                    <Button variant="ghost" onClick={() => setDialog({ editing: u })} aria-label={`Edit update from ${formatDateTime(u.sentAt)}`}>
                      Edit
                    </Button>
                    <Button variant="ghost" onClick={() => setDeleting(u)} aria-label={`Delete update from ${formatDateTime(u.sentAt)}`}>
                      Delete
                    </Button>
                  </div>
                ),
              },
            ]}
          />
          <ShowMore shown={Math.min(updatesShown.limit, updates.length)} total={updates.length} noun="updates" onMore={updatesShown.more} />
        </>
      )}

      {dialog !== null && (
        <UpdateDialog
          key={dialog.editing?.id ?? 'new'}
          record={record}
          editing={dialog.editing}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setActionError(null);
            void load();
          }}
          onGone={() => {
            setDialog(null);
            setActionError('That update no longer exists. The list has been refreshed.');
            void load();
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this update?"
        confirmLabel="Delete update"
        destructive
        onConfirm={async () => {
          if (deleting) await deleteUpdate(deleting.id);
          setActionError(null);
          await load();
        }}
        onClose={() => setDeleting(null)}
      >
        The record of this update is removed. If it was the latest, the next update due falls back to the one before it.
      </ConfirmDialog>
    </div>
  );
}

function UpdateDialog({
  record,
  editing,
  onClose,
  onSaved,
  onGone,
}: {
  record: CaseRecord;
  editing: ClientUpdate | null;
  onClose: () => void;
  onSaved: () => void;
  onGone: () => void;
}) {
  const [sentAt, setSentAt] = useState(editing?.sentAt ?? nowLocalIso());
  const caseId = record.id;
  // A new update starts with the case's client as who was told; the PI can change it.
  const [contactId, setContactId] = useState<number | null>(editing ? editing.contactId : record.clientContactId);
  const [recipient, setRecipient] = useState(editing ? editing.recipient : record.clientContactId === null ? record.client.trim() : '');
  const [method, setMethod] = useState<UpdateMethod>(editing?.method ?? 'email');
  const [summary, setSummary] = useState(editing?.summary ?? '');
  const [nextDue, setNextDue] = useState(editing?.nextUpdateDue ?? '');
  const [problems, setProblems] = useState<UpdateProblems>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The client's name, read from the contact, fills the name box unless something was typed there first.
  useEffect(() => {
    if (editing || record.clientContactId === null) return;
    let current = true;
    getContact(record.clientContactId).then(
      (client) => {
        if (!current) return;
        if (client) setRecipient((typed) => (typed === '' ? client.name : typed));
        // Deleted since the case was read: do not link the update to it.
        else setContactId((chosen) => (chosen === record.clientContactId ? null : chosen));
      },
      (error: unknown) => console.error('The client could not be read.', error),
    );
    return () => {
      current = false;
    };
  }, [editing, record.clientContactId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const input = { sentAt, contactId, recipient: recipient.trim(), method, summary, nextUpdateDue: nextDue === '' ? null : nextDue };
    const found = updateProblems(input, todayIso());
    setProblems(found);
    if (hasProblems(found)) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (editing) await updateUpdate(editing.id, input);
      else await createUpdate(caseId, input);
      onSaved();
    } catch (error) {
      const message = errorMessage(error);
      if (editing && message.includes('no longer exists')) onGone();
      else setSaveError(`The update was not saved. ${message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={editing ? 'Edit update' : 'Add update'}
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form="updates-form" busy={saving} busyLabel="Saving…">
            Save update
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="updates-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError !== null && (
          <Callout tone="warning">
            <p>{saveError}</p>
          </Callout>
        )}
        <FieldRow>
          <Field label="Date and time" required error={problems.sentAt ?? null}>
            <DateTimeInput value={sentAt} onChange={setSentAt} />
          </Field>
          <Field label="How">
            <Select value={method} onChange={(value) => setMethod(value as UpdateMethod)} options={METHOD_OPTIONS} />
          </Field>
        </FieldRow>
        <ContactPicker
          label="Who was told"
          value={contactId}
          onChange={(contact) => {
            setContactId(contact?.id ?? null);
            if (contact) setRecipient(contact.name);
          }}
          allowCreate
          hint={
            !editing && record.clientContactId !== null && contactId === record.clientContactId
              ? 'The case’s client. Choose someone else if another person was told.'
              : 'Choose a contact, or type a name below.'
          }
        />
        <Field
          label="Recipient name"
          hint="Filled in from the contact. Type a name here if the person is not in your contacts."
          error={problems.recipient ?? null}
        >
          <TextInput value={recipient} onChange={setRecipient} maxLength={MAX_RECIPIENT_LENGTH + 50} />
        </Field>
        <Field label="Summary" required hint="What the client was told." error={problems.summary ?? null}>
          <TextArea value={summary} onChange={setSummary} rows={5} maxLength={MAX_SUMMARY_LENGTH + 500} />
        </Field>
        <Field label="Next update due" hint="Leave empty if no update was promised." error={problems.nextUpdateDue ?? null}>
          <DateInput value={nextDue} onChange={setNextDue} />
        </Field>
      </form>
    </Dialog>
  );
}
