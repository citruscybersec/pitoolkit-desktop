// The business details form: its state, its saving, and its fields. Settings ›
// Business details wraps it with a heading and a Save button; the first-start
// guide shows the same fields and saves them with its Next button.

import { useCallback, useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { Field, FieldRow, TextArea, TextInput } from '../../ui';
import { loadBusiness, saveBusiness, ValidationError } from './repo';
import type { BusinessValues, Problems } from './values';

export interface BusinessForm {
  /** `null` until loaded. */
  values: BusinessValues | null;
  loadError: string | null;
  problems: Problems<BusinessValues>;
  saveError: string | null;
  /** True after a save, until the next change. */
  saved: boolean;
  saving: boolean;
  load: () => Promise<void>;
  set: (key: keyof BusinessValues) => (value: string) => void;
  /** Checks and saves what is on screen. Resolves true when saved; otherwise the problem is shown and it resolves false. */
  save: () => Promise<boolean>;
}

/** Loads the saved details once, and keeps what is typed until it is saved. */
export function useBusinessForm(): BusinessForm {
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

  const set = (key: keyof BusinessValues) => (value: string) => {
    setValues((current) => (current === null ? current : { ...current, [key]: value }));
    setSaved(false);
  };

  async function save(): Promise<boolean> {
    if (saving || values === null) return false;
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      setValues(await saveBusiness(values));
      setProblems({});
      setSaved(true);
      return true;
    } catch (error) {
      if (error instanceof ValidationError) setProblems(error.problems as Problems<BusinessValues>);
      else setSaveError(errorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return { values, loadError, problems, saveError, saved, saving, load, set, save };
}

/** The fields, with each one's problem under it. Render only once `form.values` is loaded. */
export function BusinessFields({ form }: { form: BusinessForm }) {
  const { values, problems, set } = form;
  if (values === null) return null;
  return (
    <>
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
    </>
  );
}
