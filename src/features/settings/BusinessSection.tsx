import { useEffect, useRef, type FormEvent } from 'react';

import { useRoute } from '../../app/router';

import { Button, Callout } from '../../ui';
import { BusinessFields, useBusinessForm } from './BusinessForm';

export function BusinessSection() {
  const form = useBusinessForm();
  const { values, loadError, saveError, saved, saving, load } = form;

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

  function submit(event: FormEvent) {
    event.preventDefault();
    void form.save();
  }

  return (
    <section aria-labelledby="settings-business-heading" className="settings-section" ref={sectionRef}>
      <h2 id="settings-business-heading">Business details</h2>
      <form className="card form" onSubmit={submit} noValidate>
        <p className="hint">These appear on reports, invoices and proofs of service.</p>
        <BusinessFields form={form} />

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
