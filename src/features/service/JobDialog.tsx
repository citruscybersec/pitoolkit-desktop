// Adding or editing a service job's details.

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { errorMessage, saveFailureMessage } from '../../lib/errors';
import { formatDate, formatMoney } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import { DEFAULT_SERVICE_FEE_CENTS, getIntegerSetting } from '../../lib/settings';
import type { Created } from '../../shared/arrivalNotice';
import { getCase } from '../../shared/cases';
import { ContactPicker } from '../../shared/ContactPicker';
import { getContact, type Contact } from '../../shared/contacts';
import { listCaseContacts } from '../contacts/repo';
import { casePeople, type CasePerson } from './people';
import { Button, Callout, DateInput, Dialog, Field, FieldRow, MoneyInput, More, TextArea, TextInput } from '../../ui';
import { loadSavedFees, type SavedFee } from '../../shared/savedFees';
import { ExtraFeesField, newRowKey, type ExtraFeeRow } from './ExtraFeesField';
import { ServiceJobMissingError, createJob, updateJob, type ServiceJob } from './repo';
import { jobProblems, type JobInput, type Problems } from './rules';

export interface JobDialogProps {
  open: boolean;
  /** The case a new job is added to. */
  caseId: number;
  /** The job being edited; omit to add a new one. */
  job?: ServiceJob;
  onClose: () => void;
  /** A new job carries a `warning` when its extra fees could not be saved. */
  onSaved: (job: Created<ServiceJob>) => void;
  /** Called when the job being edited turns out to have been deleted. */
  onMissing?: () => void;
}

const FORM_ID = 'service-job-form';

export function JobDialog({ open, caseId, job, onClose, onSaved, onMissing }: JobDialogProps) {
  const [recipientName, setRecipientName] = useState('');
  const [contactId, setContactId] = useState<number | null>(null);
  const [documents, setDocuments] = useState('');
  const [serviceAddress, setServiceAddress] = useState('');
  const [deadline, setDeadline] = useState('');
  const [courtDate, setCourtDate] = useState('');
  const [instructions, setInstructions] = useState('');
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [feeHint, setFeeHint] = useState<string | null>(null);
  const [extraFees, setExtraFees] = useState<ExtraFeeRow[]>([]);
  const [savedFees, setSavedFees] = useState<SavedFee[]>([]);
  // The fee is for billing: with Billing off it is not asked for. A new job then has none, and a job keeps its own.
  const billing = useSectionOn('billing');
  const [problems, setProblems] = useState<Problems<JobInput>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // For a new job: the people on the case, offered as recipients, and the case's due date.
  const [people, setPeople] = useState<CasePerson[]>([]);
  const [caseDueDate, setCaseDueDate] = useState<string | null>(null);
  const [fillProblem, setFillProblem] = useState<string | null>(null);
  // The address the last one-click choice filled in, so choosing someone else replaces it rather than keeping it.
  const filledAddress = useRef<string | null>(null);

  const billed = job !== undefined && job.invoiceId !== null;

  // Start afresh each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setProblems({});
    setSaveError(null);
    setSaving(false);
    setRecipientName(job?.recipientName ?? '');
    setContactId(job?.recipientContactId ?? null);
    setDocuments(job?.documents ?? '');
    setServiceAddress(job?.serviceAddress ?? '');
    setDeadline(job?.deadline ?? '');
    setCourtDate(job?.courtDate ?? '');
    setInstructions(job?.instructions ?? '');
    setFeeCents(job ? job.feeCents : null);
    setFeeHint(null);
    setExtraFees((job?.extraFees ?? []).map((fee) => ({ key: newRowKey(), id: fee.id, name: fee.name, amountCents: fee.amountCents })));
    setSavedFees([]);
    setPeople([]);
    setCaseDueDate(null);
    setFillProblem(null);
    filledAddress.current = null;
    let cancelled = false;
    // The fee names saved in Settings, offered in one click. Without them the fees can still be typed.
    loadSavedFees()
      .then((fees) => {
        if (!cancelled) setSavedFees(fees ?? []);
      })
      .catch((error: unknown) => console.error('The saved extra fee names could not be read.', error));
    if (job) {
      return () => {
        cancelled = true;
      };
    }
    // Defaults the PI can change: the case's due date, and the people already on the case.
    getCase(caseId)
      .then((record) => {
        if (cancelled || !record?.dueDate) return;
        const due = record.dueDate;
        setCaseDueDate(due);
        setDeadline((current) => (current === '' ? due : current));
      })
      .catch((error: unknown) => console.error('The case’s due date could not be read.', error));
    listCaseContacts(caseId)
      .then((links) => {
        if (!cancelled) setPeople(casePeople(links));
      })
      .catch((error: unknown) => console.error('The people on the case could not be read.', error));
    getIntegerSetting(DEFAULT_SERVICE_FEE_CENTS, -1)
      .then((cents) => {
        if (cancelled) return;
        if (cents >= 0) {
          setFeeCents(cents);
          setFeeHint(`The default service fee from Settings is ${formatMoney(cents)}.`);
        } else {
          setFeeHint('No default service fee is set in Settings. Enter the fee for this job, or 0 for none.');
        }
      })
      .catch((error: unknown) => {
        console.error('The default service fee could not be read.', error);
        if (!cancelled) setFeeHint('The default service fee could not be read. Enter the fee for this job.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, job, caseId]);

  /** Clears an address filled in for the person chosen before, unless the PI has changed it since. */
  function forgetFilledAddress() {
    const filled = filledAddress.current;
    filledAddress.current = null;
    if (filled !== null) setServiceAddress((current) => (current === filled ? '' : current));
  }

  /** Fills the recipient from a person on the case: the name, the linked contact and, if it has one, the address. */
  async function choosePerson(person: CasePerson) {
    setFillProblem(null);
    setRecipientName(person.name);
    setContactId(person.contactId);
    let contact: Contact | null;
    try {
      contact = await getContact(person.contactId);
    } catch (error) {
      forgetFilledAddress();
      setFillProblem(`${person.name}’s address could not be read. ${errorMessage(error)} Type the service address below.`);
      return;
    }
    if (!contact) {
      forgetFilledAddress();
      setContactId(null);
      setFillProblem(`${person.name} is no longer in your contacts. The name was filled in; type the service address below.`);
      return;
    }
    setRecipientName(contact.name);
    if (contact.address.trim() !== '') {
      setServiceAddress(contact.address);
      filledAddress.current = contact.address;
      return;
    }
    // The address of the person chosen before is not this person's address.
    forgetFilledAddress();
    setFillProblem(`${contact.name} has no address in your contacts. Type the service address below.`);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const input: JobInput = {
      recipientName,
      recipientContactId: contactId,
      documents,
      serviceAddress,
      deadline: deadline === '' ? null : deadline,
      courtDate: courtDate === '' ? null : courtDate,
      instructions,
      feeCents: billing ? (feeCents ?? Number.NaN) : (job?.feeCents ?? 0),
      // With Billing off the fees are not shown, so they are left as they are.
      ...(billing
        ? { extraFees: extraFees.map((row) => ({ ...(row.id !== undefined ? { id: row.id } : {}), name: row.name, amountCents: row.amountCents ?? Number.NaN })) }
        : {}),
    };
    const found = jobProblems(input);
    setProblems(found);
    setSaveError(null);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const saved = job ? await updateJob(job.id, input) : await createJob(caseId, input);
      setSaving(false);
      onSaved(saved);
    } catch (error) {
      setSaving(false);
      if (error instanceof ServiceJobMissingError && onMissing) {
        onMissing();
        return;
      }
      setSaveError(saveFailureMessage('The job was not saved.', error));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={job ? 'Edit service job' : 'Add service job'}
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form={FORM_ID} busy={saving} busyLabel="Saving…">
            {job ? 'Save changes' : 'Add job'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="service-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError !== null && (
          <Callout tone="warning">
            <p>{saveError}</p>
          </Callout>
        )}
        <Field
          label="Recipient"
          required
          error={problems.recipientName}
          hint={
            billed ? (
              <>
                On invoice{job?.invoiceNumber ? ` ${job.invoiceNumber}` : ''}, so the name cannot be changed here.
                <More>It is printed on the invoice. While the invoice is a draft, take the job off it first.</More>
              </>
            ) : (
              'The person or business to be served.'
            )
          }
        >
          <TextInput value={recipientName} onChange={setRecipientName} disabled={saving || billed} />
        </Field>
        {!job && people.length > 0 && (
          <div className="service-people" role="group" aria-labelledby={`${FORM_ID}-people`}>
            <p id={`${FORM_ID}-people`} className="hint service-flush">
              People on this case. Choose one to fill in the recipient, the linked contact and the address.
            </p>
            <div className="service-people-list">
              {people.map((person) => (
                <Button
                  key={person.contactId}
                  className="service-person"
                  onClick={() => void choosePerson(person)}
                  disabled={saving}
                  aria-label={`Fill in ${person.name} (${person.involvement})`}
                >
                  <span className="service-person-name">{person.name}</span>
                  <span className="service-person-role">{person.involvement}</span>
                </Button>
              ))}
            </div>
            {fillProblem !== null && <p className="hint service-flush">{fillProblem}</p>}
          </div>
        )}
        <ContactPicker
          label="Linked contact"
          value={contactId}
          hint="Optional. Choosing a contact fills in the name and address below if they are empty."
          allowCreate
          disabled={saving}
          onChange={(contact) => {
            setContactId(contact?.id ?? null);
            if (!contact) return;
            if (recipientName.trim() === '' && !billed) setRecipientName(contact.name);
            if (serviceAddress.trim() === '' && contact.address !== '') setServiceAddress(contact.address);
          }}
        />
        <Field label="Documents to serve" error={problems.documents} hint="For example: Deposition subpoena; Notice of deposition.">
          <TextArea value={documents} onChange={setDocuments} rows={3} disabled={saving} />
        </Field>
        <Field label="Service address" error={problems.serviceAddress}>
          <TextArea value={serviceAddress} onChange={setServiceAddress} rows={3} disabled={saving} />
        </Field>
        <FieldRow>
          <Field
            label="Serve by"
            error={problems.deadline}
            hint={
              !job && caseDueDate !== null && deadline === caseDueDate
                ? `The case’s due date, ${formatDate(caseDueDate)}. Change it if this job is due sooner. Shown on the calendar.`
                : 'Optional. Shown on the calendar.'
            }
          >
            <DateInput value={deadline} onChange={setDeadline} disabled={saving} />
          </Field>
          <Field label="Court date" error={problems.courtDate} hint="Optional. When the matter is to be heard. Shown on the calendar.">
            <DateInput value={courtDate} onChange={setCourtDate} disabled={saving} />
          </Field>
        </FieldRow>
        <FieldRow>
          {billing && (
            <Field
              label="Flat fee"
              required
              error={problems.feeCents}
              hint={
                billed ? (
                  <>
                    On invoice{job?.invoiceNumber ? ` ${job.invoiceNumber}` : ''}, so the fee cannot be changed here.
                    <More>While the invoice is a draft, take the job off it first.</More>
                  </>
                ) : (
                  feeHint
                )
              }
            >
              <MoneyInput value={feeCents} onChange={setFeeCents} disabled={saving || billed} />
            </Field>
          )}
        </FieldRow>
        {billing && (
          <ExtraFeesField
            rows={extraFees}
            onChange={setExtraFees}
            saved={savedFees}
            feeCents={feeCents}
            locked={billed}
            lockedHint={`On invoice${job?.invoiceNumber ? ` ${job.invoiceNumber}` : ''}, so the extra fees cannot be changed here. While the invoice is a draft, take the job off it first.`}
            disabled={saving}
            problem={problems.extraFees}
          />
        )}
        <Field label="Instructions from the client" error={problems.instructions}>
          <TextArea value={instructions} onChange={setInstructions} rows={3} disabled={saving} />
        </Field>
      </form>
    </Dialog>
  );
}
