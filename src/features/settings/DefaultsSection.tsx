import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { useSectionOn } from '../../lib/sections';
import { Button, Callout, Field, FieldRow, MoneyInput, More, TextInput } from '../../ui';
import { loadDefaults, saveDefaults, ValidationError, type LoadedDefaults } from './repo';
import type { DefaultsValues, Problems } from './values';

/** Settings › Defaults. The rates, fee and invoice numbers are Billing's, and hidden while it is off; the folder for new cases is not. */
export function DefaultsSection() {
  const billing = useSectionOn('billing');
  const [loaded, setLoaded] = useState<LoadedDefaults | null>(null);
  const [values, setValues] = useState<DefaultsValues | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems<DefaultsValues>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Why the folder shown cannot be used, or why the one just chosen was not taken. */
  const [folderProblem, setFolderProblem] = useState<string | null>(null);
  const parentFolder = values?.parentFolder ?? '';

  // A location saved before such folders were refused is still shown, with the reason.
  useEffect(() => {
    let cancelled = false;
    void appFolderRefusal(parentFolder).then((refused) => {
      if (!cancelled) setFolderProblem(refused);
    });
    return () => {
      cancelled = true;
    };
  }, [parentFolder]);

  // The invoice number is read afresh each time the screen opens, because
  // billing moves it forward when it creates an invoice.
  const load = useCallback(async () => {
    try {
      const result = await loadDefaults();
      setLoaded(result);
      setValues(result.values);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError !== null) {
    return (
      <section aria-labelledby="settings-defaults-heading">
        <h2 id="settings-defaults-heading">Defaults</h2>
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>Your defaults could not be loaded. {loadError}</p>
        </Callout>
      </section>
    );
  }
  if (values === null || loaded === null) {
    return (
      <section aria-labelledby="settings-defaults-heading">
        <h2 id="settings-defaults-heading">Defaults</h2>
        <p className="muted">Loading…</p>
      </section>
    );
  }

  const update = (patch: Partial<DefaultsValues>) => {
    setValues({ ...values, ...patch });
    setSaved(false);
  };

  async function chooseFolder() {
    setSaveError(null);
    try {
      const chosen = await pickFolder('Choose where new case folders are created', values?.parentFolder || undefined);
      if (chosen === null) return;
      const refused = await appFolderRefusal(chosen);
      if (refused) {
        setFolderProblem(`That folder was not chosen. ${refused}`);
        return;
      }
      setFolderProblem(null);
      update({ parentFolder: chosen });
    } catch (error) {
      setSaveError(errorMessage(error));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || values === null || loaded === null) return;
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      const result = await saveDefaults(values, loaded, { billing });
      setLoaded(result);
      setValues(result.values);
      setProblems({});
      setSaved(true);
    } catch (error) {
      if (error instanceof ValidationError) setProblems(error.problems as Problems<DefaultsValues>);
      else setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="settings-defaults-heading" className="settings-section">
      <h2 id="settings-defaults-heading">Defaults</h2>
      <form className="card form" onSubmit={(event) => void submit(event)} noValidate>
        {billing && (
          <FieldRow>
            <Field label="Hourly rate" error={problems.hourlyRateCents}>
              <MoneyInput value={values.hourlyRateCents} onChange={(cents) => update({ hourlyRateCents: cents })} />
            </Field>
            <Field label="Flat service fee" hint="Used for subpoena service." error={problems.serviceFeeCents}>
              <MoneyInput value={values.serviceFeeCents} onChange={(cents) => update({ serviceFeeCents: cents })} />
            </Field>
          </FieldRow>
        )}

        <div className="settings-folder">
          <div>
            <span className="caps">New case folders go in</span>
            <p className={values.parentFolder ? 'path' : 'muted'}>
              {values.parentFolder || 'Not set. You choose one for each new case.'}
            </p>
          </div>
          <div className="actions">
            <Button onClick={() => void chooseFolder()}>{values.parentFolder ? 'Change folder…' : 'Choose folder…'}</Button>
            {values.parentFolder !== '' && (
              <Button variant="ghost" onClick={() => update({ parentFolder: '' })}>
                Clear
              </Button>
            )}
          </div>
        </div>
        {folderProblem !== null && (
          <Callout tone="warning">
            <p>{folderProblem}</p>
          </Callout>
        )}

        {billing && (
          <FieldRow>
            <Field label="Invoice prefix" hint="Put before the number, for example INV-." error={problems.invoicePrefix}>
              <TextInput value={values.invoicePrefix} onChange={(value) => update({ invoicePrefix: value })} />
            </Field>
            <Field
              label="Next invoice number"
              hint={
                <>
                  {/^\d+$/.test(values.invoiceNext.trim())
                    ? `The next invoice will be ${values.invoicePrefix.trim()}${values.invoiceNext.trim()}.`
                    : 'The number the next invoice gets.'}
                  <More>The number moves up by itself as invoices are created.</More>
                </>
              }
              error={problems.invoiceNext}
            >
              <TextInput
                inputMode="numeric"
                value={values.invoiceNext}
                onChange={(value) => update({ invoiceNext: value })}
              />
            </Field>
          </FieldRow>
        )}

        {saveError !== null && (
          <Callout tone="warning">
            <p>{saveError}</p>
          </Callout>
        )}
        {saved && (
          <Callout>
            <p>Defaults saved.</p>
          </Callout>
        )}
        <div className="actions">
          <Button type="submit" variant="primary" busy={saving} busyLabel="Saving…">
            Save defaults
          </Button>
        </div>
      </form>
    </section>
  );
}
