import { useRef, useState, type FormEvent } from 'react';

import { Link, navigate } from '../../app/router';
import { NEW_OUTLOOK_LINE, fromNewOutlook, type DropSnapshot } from '../../lib/drop';
import { errorMessage } from '../../lib/errors';
import { formatBytes, formatDateTime } from '../../lib/format';
import { CASE_TYPE_LABELS, CASE_TYPES, type CaseType } from '../../shared/cases';
import {
  CaseFolderChooser,
  caseFolderProblem,
  initialCaseFolderChoice,
  type CaseFolderChoice,
} from '../../shared/CaseFolderChooser';
import { ContactPicker } from '../../shared/ContactPicker';
import type { Contact } from '../../shared/contacts';
import {
  Badge,
  Button,
  ButtonLink,
  Callout,
  Card,
  Checkbox,
  DateInput,
  DropZone,
  Field,
  FieldRow,
  PageHeader,
  Select,
  TextInput,
} from '../../ui';
import type { ParsedEmail } from './email';
import {
  findSenderContact,
  newProgress,
  runIntake,
  stripSubjectPrefixes,
  type IntakeOutcome,
  type IntakePlan,
  type IntakeProgress,
} from './intake';

const MAX_TITLE_CHARS = 200;
const PREVIEW_CHARS = 400;

interface ReadEmail {
  /** Changes for every email read, so the form starts afresh. */
  id: number;
  file: { name: string; bytes: Uint8Array };
  email: ParsedEmail;
  /** A contact whose email is the sender's. */
  match: Contact | null;
  /** Set when the contact lookup failed. */
  matchError: string | null;
  /** About other files that came in the same drop. */
  note: string | null;
}

const isEmailName = (name: string) => /\.(msg|eml)$/i.test(name.trim());

/** Picks the one email out of a drop, or says plainly why it cannot. */
function chooseFromDrop(snapshot: DropSnapshot): { file: File; note: string | null } | { problem: string } {
  const { files } = snapshot;
  if (fromNewOutlook(snapshot)) {
    return {
      problem: `${NEW_OUTLOOK_LINE} In Outlook, use Save as to save the email, then choose the saved file with "Choose file…".`,
    };
  }
  if (files.length === 0) {
    return {
      problem:
        'Nothing arrived as a file. In Outlook, open the email and use File › Save As to save it, then choose the saved file with "Choose file…".',
    };
  }
  const emails = files.filter((file) => isEmailName(file.name));
  if (emails.length === 0) {
    return {
      problem:
        files.length === 1
          ? `"${files[0].name}" is not an email file. Drag the email itself from Outlook (it arrives as a .msg file), or choose a saved .msg or .eml file.`
          : 'None of the dropped files is an email. Drag the email itself from Outlook, or choose a saved .msg or .eml file.',
    };
  }
  if (emails.length > 1) {
    return {
      problem: `You dropped ${emails.length} emails. A case is started from one email: drag just the email that asks for the work. The others can be dragged onto the case's Files tab afterwards.`,
    };
  }
  const others = files.filter((file) => file !== emails[0]);
  return {
    file: emails[0],
    note:
      others.length === 0
        ? null
        : `Only the email is used here. ${others.length === 1 ? 'The other file' : `The other ${others.length} files`} you dropped (${others
            .map((file) => `"${file.name}"`)
            .join(
              ', ',
            )}) ${others.length === 1 ? 'was' : 'were'} not saved. The email's own attachments are saved with it; drag anything else onto the case's Files tab.`,
  };
}

export function IntakeScreen() {
  const [read, setRead] = useState<ReadEmail | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const readCount = useRef(0);

  async function readFile(file: File, note: string | null) {
    setReading(true);
    setReadError(null);
    try {
      // The readers are loaded on first use, so they are not part of starting the app.
      const { emailFileProblem, parseEmail } = await import('./parse');
      const problem = emailFileProblem(file.name, file.size);
      if (problem !== null) throw new Error(problem);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const email = await parseEmail(bytes, file.name);
      let match: Contact | null = null;
      let matchError: string | null = null;
      try {
        match = await findSenderContact(email.senderEmail);
      } catch (error) {
        matchError = errorMessage(error);
      }
      readCount.current += 1;
      setRead({ id: readCount.current, file: { name: file.name, bytes }, email, match, matchError, note });
    } catch (error) {
      setReadError(errorMessage(error));
    } finally {
      setReading(false);
    }
  }

  function onDrop(snapshot: DropSnapshot) {
    if (reading) return;
    const choice = chooseFromDrop(snapshot);
    if ('problem' in choice) {
      setReadError(choice.problem);
      return;
    }
    void readFile(choice.file, choice.note);
  }

  return (
    <section className="narrow">
      <PageHeader title="New case from email" back={{ to: '/cases', label: 'Cases' }} />

      {read === null ? (
        <>
          {readError !== null && (
            <Callout tone="warning">
              <p>{readError}</p>
            </Callout>
          )}
          <DropZone onDrop={onDrop} busy={reading} busyTitle="Reading the email…" title="Drag the email here">
            <p>
              Drag one email straight from Outlook, or choose a saved .msg or .eml file. The case is filled in from it,
              and the email and its attachments are saved into the new case folder.
            </p>
            <Button onClick={() => fileInput.current?.click()} disabled={reading}>
              Choose file…
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".msg,.eml"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void readFile(file, null);
              }}
            />
          </DropZone>
        </>
      ) : (
        <IntakeForm key={read.id} read={read} onReset={() => setRead(null)} />
      )}
    </section>
  );
}

function EmailSummary(props: { email: ParsedEmail; fileName: string; onReset: () => void; resetDisabled: boolean }) {
  const { email, fileName } = props;
  const sender = [email.senderName, email.senderEmail ? `<${email.senderEmail}>` : ''].filter(Boolean).join(' ');
  const preview = email.bodyText.replace(/\s+/g, ' ').trim();
  return (
    <Card className="intake-summary">
      <div className="intake-summary-header">
        <h2>The email</h2>
        <Button variant="ghost" onClick={props.onReset} disabled={props.resetDisabled}>
          Use a different email
        </Button>
      </div>
      <dl className="intake-details">
        <div>
          <dt className="caps">Subject</dt>
          <dd>{email.subject || <span className="muted">No subject</span>}</dd>
        </div>
        <div>
          <dt className="caps">From</dt>
          <dd>{sender || <span className="muted">The email does not say who sent it</span>}</dd>
        </div>
        <div>
          <dt className="caps">Sent</dt>
          <dd>
            {email.sentAt ? formatDateTime(email.sentAt) : <span className="muted">Not recorded in the email</span>}
          </dd>
        </div>
        <div>
          <dt className="caps">File</dt>
          <dd className="path">{fileName}</dd>
        </div>
      </dl>

      <h3 className="caps intake-subheading">
        {email.attachments.length === 0
          ? 'No attachments'
          : email.attachments.length === 1
            ? '1 attachment'
            : `${email.attachments.length} attachments`}
      </h3>
      {email.attachments.length > 0 && (
        <ul className="intake-attachments">
          {email.attachments.map((attachment) => (
            <li key={attachment.name}>
              <span className="file-name">{attachment.name}</span>{' '}
              <span className="muted">{formatBytes(attachment.bytes.byteLength)}</span>
              {attachment.inline && <Badge>In the email body</Badge>}
            </li>
          ))}
        </ul>
      )}
      {email.skippedAttachments.length > 0 && (
        <ul className="intake-attachments">
          {email.skippedAttachments.map((attachment, n) => (
            <li key={`${attachment.name}-${n}`}>
              <span className="file-name">{attachment.name}</span>{' '}
              <span className="muted">Not saved separately. {attachment.reason}</span>
            </li>
          ))}
        </ul>
      )}

      {preview !== '' && (
        <p className="intake-preview muted">
          {preview.length > PREVIEW_CHARS ? `${Array.from(preview).slice(0, PREVIEW_CHARS).join('')}…` : preview}
        </p>
      )}
    </Card>
  );
}

function IntakeForm({ read, onReset }: { read: ReadEmail; onReset: () => void }) {
  const { email, match } = read;
  const hasSender = email.senderName !== '' || email.senderEmail !== '';

  const [title, setTitle] = useState(() =>
    Array.from(stripSubjectPrefixes(email.subject)).slice(0, MAX_TITLE_CHARS).join(''),
  );
  const [caseType, setCaseType] = useState<CaseType>('general');
  const [dueDate, setDueDate] = useState('');
  const [folder, setFolder] = useState<CaseFolderChoice>(initialCaseFolderChoice);
  const [clientId, setClientId] = useState<number | null>(match?.id ?? null);
  // Not ticked when the lookup failed: the sender may well be a contact already.
  const [addSender, setAddSender] = useState(match === null && hasSender && read.matchError === null);
  const [newName, setNewName] = useState(email.senderName || email.senderEmail);
  const [newEmail, setNewEmail] = useState(email.senderEmail);

  const [titleError, setTitleError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const progress = useRef<IntakeProgress>(newProgress());
  const plan = useRef<IntakePlan | null>(null);
  const [outcome, setOutcome] = useState<IntakeOutcome | null>(null);

  // Once anything has been created, the choices are fixed: "Try again" finishes what was started.
  const started = outcome !== null && !outcome.nothingDone;
  const locked = saving || started;

  async function go(current: IntakePlan) {
    setSaving(true);
    setFormError(null);
    const result = await runIntake(current, progress.current);
    if (result.complete && progress.current.caseId !== null) {
      navigate(`/cases/${progress.current.caseId}/emails`, { replace: true });
      return;
    }
    setSaving(false);
    if (result.nothingDone) {
      // Nothing was created, so the form stays editable and a fresh start is safe.
      progress.current = newProgress();
      setOutcome(null);
      setFormError(result.steps.find((step) => step.status === 'failed')?.detail ?? 'The case could not be started.');
    } else {
      setOutcome(result);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    const cleanTitle = title.trim();
    const problems = {
      title: cleanTitle === '' ? 'Enter a title for the case.' : null,
      name: addSender && newName.trim() === '' ? 'Enter a name for the new client.' : null,
      folder: caseFolderProblem(folder),
    };
    setTitleError(problems.title);
    setNameError(problems.name);
    setFormError(problems.folder);
    if (problems.title || problems.name || problems.folder) return;

    plan.current = {
      title: cleanTitle,
      folder,
      caseType,
      dueDate,
      client: addSender
        ? { kind: 'new', name: newName.trim(), email: newEmail.trim() }
        : { kind: 'existing', contactId: clientId },
      emailFile: read.file,
      email,
    };
    void go(plan.current);
  }

  return (
    <>
      {read.note !== null && (
        <Callout>
          <p>{read.note}</p>
        </Callout>
      )}

      <EmailSummary email={email} fileName={read.file.name} onReset={onReset} resetDisabled={locked} />

      {outcome !== null && (
        <Progress
          outcome={outcome}
          caseId={progress.current.caseId}
          retrying={saving}
          onRetry={() => plan.current && void go(plan.current)}
        />
      )}

      {!started && (
        <form className="card form" onSubmit={submit} noValidate>
          <h2>The new case</h2>
          <Field
            label="Case title"
            required
            error={titleError}
            hint={
              email.subject === ''
                ? 'The email has no subject, so type a title.'
                : 'From the email subject. You can change it.'
            }
          >
            <TextInput value={title} onChange={setTitle} maxLength={MAX_TITLE_CHARS} disabled={locked} />
          </Field>

          <fieldset className="field intake-client" disabled={locked}>
            <legend>Client</legend>
            {match !== null && (
              <p className="hint">The sender's email matches {match.name}, who is already a contact.</p>
            )}
            {read.matchError !== null && (
              <p className="callout callout-warning" role="alert">
                The app could not check whether the sender is already a contact. {read.matchError} Choose the client
                below if they are.
              </p>
            )}
            {match === null && hasSender && (
              <Checkbox label="Add the sender as a new client" checked={addSender} onChange={setAddSender} />
            )}
            {addSender ? (
              <FieldRow>
                <Field label="Name" required error={nameError}>
                  <TextInput value={newName} onChange={setNewName} maxLength={200} />
                </Field>
                <Field label="Email">
                  <TextInput type="email" value={newEmail} onChange={setNewEmail} maxLength={320} />
                </Field>
              </FieldRow>
            ) : (
              <ContactPicker
                label={match !== null ? 'Client contact' : 'Existing client'}
                value={clientId}
                onChange={(contact) => setClientId(contact?.id ?? null)}
                clientsOnly
                allowCreate
                disabled={locked}
                hint={
                  hasSender ? undefined : 'The email does not say who sent it. Choose the client, or leave this empty.'
                }
              />
            )}
          </fieldset>

          <FieldRow>
            <Field label="Case type">
              <Select
                value={caseType}
                onChange={(value) => setCaseType(value as CaseType)}
                options={CASE_TYPES.map((type) => ({ value: type, label: CASE_TYPE_LABELS[type] }))}
                disabled={locked}
              />
            </Field>
            <Field label="Due date">
              <DateInput value={dueDate} onChange={setDueDate} disabled={locked} />
            </Field>
          </FieldRow>

          <CaseFolderChooser value={folder} onChange={setFolder} disabled={locked} />

          {formError !== null && (
            <p className="callout callout-warning" role="alert">
              {formError}
            </p>
          )}

          <div className="actions">
            <Button type="submit" variant="primary" busy={saving} busyLabel="Creating…">
              Create case
            </Button>
            {saving ? (
              <Button variant="ghost" disabled>
                Cancel
              </Button>
            ) : (
              <ButtonLink to="/cases" variant="ghost">
                Cancel
              </ButtonLink>
            )}
          </div>
        </form>
      )}
    </>
  );
}

function Progress(props: { outcome: IntakeOutcome; caseId: number | null; retrying: boolean; onRetry: () => void }) {
  const { outcome, caseId } = props;
  const done = outcome.steps.filter((step) => step.status === 'done').length;
  return (
    <div className="card intake-outcome" role="alert">
      <h2>
        The case was only partly set up: {done} of {outcome.steps.length} steps done
      </h2>
      <ul className="intake-steps">
        {outcome.steps.map((step, n) => (
          <li key={n}>
            {step.status === 'done' ? (
              <Badge tone="success">Done</Badge>
            ) : step.status === 'failed' ? (
              <Badge tone="danger">Failed</Badge>
            ) : (
              <Badge>Not done</Badge>
            )}{' '}
            <span>{step.label}</span>
            {step.detail && (
              <span className={step.status === 'failed' ? 'problem' : 'muted'}>
                {step.status === 'failed' ? ` ${step.detail}` : ` (${step.detail})`}
              </span>
            )}
          </li>
        ))}
      </ul>
      <h3 className="caps intake-subheading">To finish</h3>
      <p>
        Choose "Try again" to do only the steps that are not done. Nothing that was done is repeated. Or finish by hand:
      </p>
      <ul className="intake-byhand">
        {outcome.byHand.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="actions">
        <Button variant="primary" busy={props.retrying} busyLabel="Trying again…" onClick={props.onRetry}>
          Try again
        </Button>
        {caseId !== null && !props.retrying && (
          <>
            <ButtonLink to={`/cases/${caseId}`}>Open the case</ButtonLink>
            <Link to={`/cases/${caseId}/files`} className="link">
              Go to the case's Files tab
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
