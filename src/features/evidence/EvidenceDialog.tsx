import { useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { Button, Callout, DateTimeInput, Dialog, Field, FieldRow, Select, TextArea, TextInput } from '../../ui';
import { formatDate } from '../../lib/format';
import { useSectionOn } from '../../lib/sections';
import {
  createEvidence,
  EVIDENCE_KINDS,
  EVIDENCE_KIND_LABELS,
  listSessionOptions,
  updateEvidence,
  type EvidenceInput,
  type EvidenceItem,
  type EvidenceKind,
  type SessionOption,
} from './repo';

const TITLE_MAX = 200;
const TEXT_MAX = 10000;

interface Props {
  open: boolean;
  onClose: () => void;
  caseId: number;
  /** The item being edited, or `null` to add a new one. */
  item: EvidenceItem | null;
  onSaved: (item: EvidenceItem) => void;
}

/** Add or edit an evidence item's details. Files are linked from the item's own screen. */
export function EvidenceDialog({ open, onClose, caseId, item, onSaved }: Props) {
  const [kind, setKind] = useState<EvidenceKind>('photo');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [collectedAt, setCollectedAt] = useState('');
  const [location, setLocation] = useState('');
  const [source, setSource] = useState('');
  const [sessionId, setSessionId] = useState('');
  // Kept in state whatever the kind is, so changing the kind away from site survey and back loses nothing.
  const [lighting, setLighting] = useState('');
  const [traffic, setTraffic] = useState('');
  const [measurements, setMeasurements] = useState('');

  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  // With Surveillance off the link to a session is not offered; a link already made is kept as it is.
  const surveillance = useSectionOn('surveillance');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Start from the item (or blank) each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setKind(item?.kind ?? 'photo');
    setTitle(item?.title ?? '');
    setDescription(item?.description ?? '');
    setCollectedAt(item?.collectedAt ?? '');
    setLocation(item?.location ?? '');
    setSource(item?.source ?? '');
    setSessionId(item?.surveillanceSessionId != null ? String(item.surveillanceSessionId) : '');
    setLighting(item?.siteLighting ?? '');
    setTraffic(item?.siteTraffic ?? '');
    setMeasurements(item?.siteMeasurements ?? '');
    setTitleError(null);
    setSaveError(null);
    setSessionsError(null);
    let current = true;
    listSessionOptions(caseId).then(
      (found) => current && setSessions(found),
      (error) => {
        if (!current) return;
        setSessions([]);
        setSessionsError(errorMessage(error));
      },
    );
    return () => {
      current = false;
    };
  }, [open, item, caseId]);

  const sessionOptions = sessions.map((session) => ({
    value: String(session.id),
    label: [formatDate(session.sessionDate), session.subject].filter((part) => part !== '').join(' · '),
  }));
  // A session that could not be listed must not be silently unlinked by saving.
  if (sessionId !== '' && !sessionOptions.some((option) => option.value === sessionId)) {
    sessionOptions.push({ value: sessionId, label: 'Linked session (not available to list)' });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (title.trim() === '') {
      setTitleError('Give the evidence a title.');
      return;
    }
    if (title.length > TITLE_MAX) {
      setTitleError(`Keep the title under ${TITLE_MAX} characters.`);
      return;
    }
    setTitleError(null);
    const input: EvidenceInput = {
      kind,
      title,
      description,
      collectedAt: collectedAt === '' ? null : collectedAt,
      location,
      source,
      surveillanceSessionId: sessionId === '' ? null : Number(sessionId),
      siteLighting: lighting,
      siteTraffic: traffic,
      siteMeasurements: measurements,
    };
    setSaving(true);
    setSaveError(null);
    try {
      const saved = item ? await updateEvidence(item.id, input) : await createEvidence(caseId, input);
      onSaved(saved);
      onClose();
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={item ? 'Edit evidence' : 'Add evidence'}
      size="large"
      footer={
        <>
          <Button variant="primary" type="submit" form="evidence-form" busy={saving} busyLabel="Saving…">
            {item ? 'Save changes' : 'Add evidence'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="evidence-form" onSubmit={(event) => void save(event)} noValidate>
        {saveError !== null && (
          <Callout tone="warning">
            <p>
              {saveError} {item ? 'Your changes were not saved.' : 'Nothing was added.'}
            </p>
          </Callout>
        )}
        <FieldRow>
          <Field label="Kind">
            <Select
              value={kind}
              onChange={(value) => setKind(value as EvidenceKind)}
              options={EVIDENCE_KINDS.map((value) => ({ value, label: EVIDENCE_KIND_LABELS[value] }))}
            />
          </Field>
          <Field label="Collected" hint="When it was collected or recorded.">
            <DateTimeInput value={collectedAt} onChange={setCollectedAt} />
          </Field>
        </FieldRow>
        <Field label="Title" required error={titleError}>
          <TextInput value={title} onChange={setTitle} maxLength={TITLE_MAX} autoFocus />
        </Field>
        <Field label="Description">
          <TextArea value={description} onChange={setDescription} maxLength={TEXT_MAX} />
        </Field>
        <FieldRow>
          <Field label="Location" hint="Where it was collected.">
            <TextInput value={location} onChange={setLocation} maxLength={TEXT_MAX} />
          </Field>
          <Field label="Source" hint="A web address, an account name, or who provided it.">
            <TextInput value={source} onChange={setSource} maxLength={TEXT_MAX} />
          </Field>
        </FieldRow>
        {surveillance && (
          <Field
            label="Surveillance session"
            hint={
              sessionsError !== null
                ? `The sessions could not be listed. ${sessionsError}`
                : 'Optional. Link this to one of the case’s surveillance sessions.'
            }
          >
            <Select value={sessionId} onChange={setSessionId} options={sessionOptions} placeholder="Not linked to a session" />
          </Field>
        )}
        {kind === 'site_survey' && (
          <fieldset className="evidence-survey">
            <legend>Site survey</legend>
            <Field label="Lighting">
              <TextArea value={lighting} onChange={setLighting} rows={3} maxLength={TEXT_MAX} />
            </Field>
            <Field label="Traffic pattern">
              <TextArea value={traffic} onChange={setTraffic} rows={3} maxLength={TEXT_MAX} />
            </Field>
            <Field label="Measurements">
              <TextArea value={measurements} onChange={setMeasurements} rows={3} maxLength={TEXT_MAX} />
            </Field>
          </fieldset>
        )}
      </form>
    </Dialog>
  );
}
