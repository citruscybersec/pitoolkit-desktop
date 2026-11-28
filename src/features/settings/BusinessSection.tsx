import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { useRoute } from '../../app/router';

import { errorMessage } from '../../lib/errors';
import { Button, Callout, Field, FieldRow, TextArea, TextInput } from '../../ui';
import { loadBusiness, saveBusiness, ValidationError } from './repo';
import type { BusinessValues, Problems } from './values';

export function BusinessSection() {
  const [values, setValues] = useState<BusinessValues | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems<BusinessValues>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setValues(await loadBusiness());
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // `?section=business` (from a "missing" list elsewhere) brings this section
  // into view once it has loaded, ready to type in.
  const { query } = useRoute();
  const asked = query.get('section') === 'business';
  const loaded = values !== null;
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!asked || !loaded) return;
    sectionRef.current?.scrollIntoView({ block: 'start' });
    // The investigator's name and license number are what other screens send the PI here for.
    const label = Array.from(sectionRef.current?.querySelectorAll('label') ?? []).find((each) => each.textContent === 'Investigator name');
    const input = label?.htmlFor ? document.getElementById(label.htmlFor) : null;
    input?.focus({ preventScroll: true });
  }, [asked, loaded]);

  if (loadError !== null) {
    return (
      <section aria-labelledby="settings-business-heading">
        <h2 id="settings-business-heading">Business details</h2>
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>Your business details could not be loaded. {loadError}</p>
        </Callout>
      </section>
    );
  }
  if (values === null) {
    return (
      <section aria-labelledby="settings-business-heading">
        <h2 id="settings-business-heading">Business details</h2>
        <p className="muted">Loading…</p>
      </section>
    );
  }

  const set = (key: keyof BusinessValues) => (value: string) => {
    setValues({ ...values, [key]: value });
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || values === null) return;
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      setValues(await saveBusiness(values));
      setProblems({});
      setSaved(true);
    } catch (error) {
      if (error instanceof ValidationError) setProblems(error.problems as Problems<BusinessValues>);
      else setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="settings-business-heading" className="settings-section" ref={sectionRef}>
      <h2 id="settings-business-heading">Business details</h2>
      <form className="card form" onSubmit={(event) => void submit(event)} noValidate>
        <p className="hint">These appear on reports, invoices and proofs of service.</p>
        <FieldRow>
          <Field label="Business name" error={problems.businessName}>
            <TextInput value={values.businessName} onChange={set('businessName')} />
          </Field>
          <Field label="Investigator name" error={problems.investigatorName}>
            <TextInput value={values.investigatorName} onChange={set('investigatorName')} />
          </Field>
        </FieldRow>
        <Field label="License number" error={problems.licenseNumber}>
          <TextInput value={values.licenseNumber} onChange={set('licenseNumber')} />
        </Field>
        <Field label="Address" error={problems.address}>
          <TextArea value={values.address} onChange={set('address')} rows={3} />
        </Field>
        <FieldRow>
          <Field label="Phone" error={problems.phone}>
            <TextInput type="tel" value={values.phone} onChange={set('phone')} />
          </Field>
          <Field label="Email" error={problems.email}>
            <TextInput type="email" value={values.email} onChange={set('email')} />
          </Field>
        </FieldRow>

        {saveError !== null && (
          <Callout tone="warning">
            <p>{saveError}</p>
          </Callout>
        )}
        {saved && (
          <Callout>
            <p>Business details saved.</p>
          </Callout>
        )}
        <div className="actions">
          <Button type="submit" variant="primary" busy={saving} busyLabel="Saving…">
            Save business details
          </Button>
        </div>
      </form>
    </section>
  );
}
