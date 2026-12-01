// Settings › Defaults: the extra fee names a service job's form offers in one
// click, each with its usual amount. Offered with three suggestions the first
// time, which the PI can take or leave.

import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { loadSavedFees, saveSavedFees, savedFeesProblem, SUGGESTED_FEES, type SavedFee } from '../../shared/savedFees';
import { Button, Callout, Field, MoneyInput, More, TextInput } from '../../ui';

interface Row extends SavedFee {
  key: number;
}

let nextKey = 1;
const rowsOf = (fees: readonly SavedFee[]): Row[] => fees.map((fee) => ({ ...fee, key: nextKey++ }));

export function SavedFeesCard() {
  // null: never saved, so the suggestions are offered.
  const [stored, setStored] = useState<SavedFee[] | null | undefined>(undefined);
  const [rows, setRows] = useState<Row[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const fees = await loadSavedFees();
      setStored(fees);
      setRows(rowsOf(fees ?? []));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function store(fees: SavedFee[], message: string) {
    setSaving(true);
    setProblem(null);
    setSaved(null);
    try {
      const clean = await saveSavedFees(fees);
      setStored(clean);
      setRows(rowsOf(clean));
      setSaved(message);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const fees = rows.map(({ name, amountCents }) => ({ name, amountCents }));
    const found = savedFeesProblem(fees);
    if (found) {
      setProblem(found);
      setSaved(null);
      return;
    }
    void store(fees, 'Extra fees saved.');
  }

  const update = (key: number, patch: Partial<SavedFee>) => {
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setSaved(null);
  };

  return (
    <form className="card form settings-fees" onSubmit={submit} noValidate aria-labelledby="settings-fees-heading">
      <h3 id="settings-fees-heading">Extra fees for service jobs</h3>
      <p className="hint">
        Names the service job form offers in one click, with the usual amount. The amount can still be changed on each
        job; leave it empty to type it each time.
      </p>
      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The saved extra fees could not be loaded. {loadError}</p>
        </Callout>
      )}
      {stored === null && (
        <Callout
          action={
            <div className="actions">
              <Button onClick={() => void store([...SUGGESTED_FEES], 'The suggested fees were added. Set their usual amounts, then save.')} disabled={saving}>
                Add these
              </Button>
              <Button variant="ghost" onClick={() => void store([], 'No fees were added. You can add your own below.')} disabled={saving}>
                No thanks
              </Button>
            </div>
          }
        >
          <p>
            Suggested: {SUGGESTED_FEES.map((fee) => fee.name).join(', ')}.
            <More label="More about the suggested fees">They are offered once. Either way, you can add, change or remove fees here at any time.</More>
          </p>
        </Callout>
      )}
      {rows.map((row, index) => (
        <div key={row.key} className="settings-fee-row">
          <Field label={`Fee ${index + 1}`}>
            <TextInput value={row.name} onChange={(name) => update(row.key, { name })} maxLength={120} />
          </Field>
          <Field label={`Usual amount of fee ${index + 1}`}>
            <MoneyInput value={row.amountCents} onChange={(amountCents) => update(row.key, { amountCents })} />
          </Field>
          <Button variant="ghost" onClick={() => setRows(rows.filter((other) => other.key !== row.key))} aria-label={`Remove fee ${index + 1}`}>
            Remove
          </Button>
        </div>
      ))}
      {stored !== undefined && rows.length === 0 && stored !== null && (
        <p className="muted">No extra fees saved. Add one, such as “Out of county” with its usual amount.</p>
      )}
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {saved !== null && (
        <p className="muted" role="status">
          {saved}
        </p>
      )}
      <div className="actions">
        <Button onClick={() => setRows([...rows, { key: nextKey++, name: '', amountCents: null }])} disabled={saving}>
          Add a fee
        </Button>
        <Button type="submit" variant="primary" busy={saving} busyLabel="Saving…" disabled={stored === undefined}>
          Save extra fees
        </Button>
      </div>
    </form>
  );
}
