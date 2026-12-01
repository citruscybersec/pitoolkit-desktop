import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { useSectionOn } from '../../lib/sections';
import { DEFAULT_PARENT_FOLDER, getSetting, subscribeToSettingChanges } from '../../lib/settings';
import { Button, Callout, Field, FieldRow, MoneyInput, More, TextInput } from '../../ui';
import { CaseFolderLocationRow } from './FolderRows';
import { SavedFeesCard } from './SavedFeesCard';
import { loadDefaults, saveDefaults, ValidationError, type LoadedDefaults } from './repo';
import type { DefaultsValues, Problems } from './values';

/** Settings › Defaults. The rates, fee and invoice numbers are Billing's, and hidden while it is off; the folder for new cases is not. */
export function DefaultsSection() {
  const billing = useSectionOn('billing');
  // Extra fees are charged on service jobs: offered while both sections are on.
  const service = useSectionOn('service');
  const [loaded, setLoaded] = useState<LoadedDefaults | null>(null);
  const [values, setValues] = useState<DefaultsValues | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems<DefaultsValues>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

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

  // The folder can also be chosen from the sidebar's Case files dialog while
  // this screen is open. Show the new one, unless the PI has changed the
  // folder here and not saved it yet. Save defaults' own writes are skipped:
  // it sets what is shown itself.
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const savingRef = useRef(false);
  useEffect(
    () =>
      subscribeToSettingChanges((key) => {
        if (key !== DEFAULT_PARENT_FOLDER || savingRef.current) return;
        void getSetting(DEFAULT_PARENT_FOLDER)
          .then((stored) => {
            const before = loadedRef.current;
            if (before === null) return;
            const folder = (stored ?? '').trim();
            setLoaded({ ...before, values: { ...before.values, parentFolder: folder } });
            setValues((current) =>
              current !== null && current.parentFolder.trim() === before.values.parentFolder.trim()
                ? { ...current, parentFolder: folder }
                : current,
            );
          })
          .catch(() => undefined);
      }),
    [],
  );

  // `?section=defaults` (from the sidebar's Case files dialog) brings the
  // folder row into view once the section has loaded, with the keyboard on
  // its button: that row is what other screens send the PI here for.
  const { query } = useRoute();
  const asked = query.get('section') === 'defaults';
  const ready = values !== null && loaded !== null;
  const folderRowRef = useRef<HTMLDivElement>(null);
  const folderButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!asked || !ready) return;
    folderRowRef.current?.scrollIntoView({ block: 'center' });
    folderButtonRef.current?.focus({ preventScroll: true });
  }, [asked, ready]);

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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || values === null || loaded === null) return;
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    savingRef.current = true;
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
      savingRef.current = false;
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

        <CaseFolderLocationRow
          folder={values.parentFolder}
          onChange={(folder) => update({ parentFolder: folder })}
          rowRef={folderRowRef}
          buttonRef={folderButtonRef}
        />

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
      {billing && service && <SavedFeesCard />}
    </section>
  );
}
