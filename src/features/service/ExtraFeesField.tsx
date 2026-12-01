// The extra fees on a service job's form: a name and an amount each, with
// the fee names saved in Settings offered in one click.

import { useId } from 'react';

import { formatMoney } from '../../lib/format';
import type { SavedFee } from '../../shared/savedFees';
import { Button, Field, MoneyInput, More, TextInput } from '../../ui';
import { MAX_EXTRA_FEE_NAME } from './rules';

/** One extra fee as the form holds it. `key` tells the rows apart; `id` is set for a fee already saved. */
export interface ExtraFeeRow {
  key: number;
  id?: number;
  name: string;
  amountCents: number | null;
}

let nextKey = 1;
export const newRowKey = () => nextKey++;

interface Props {
  rows: ExtraFeeRow[];
  onChange: (rows: ExtraFeeRow[]) => void;
  /** The fee names saved in Settings. */
  saved: readonly SavedFee[];
  feeCents: number | null;
  /** On an invoice: shown, but not changed here. */
  locked: boolean;
  lockedHint?: string;
  disabled?: boolean;
  problem?: string;
}

export function ExtraFeesField({ rows, onChange, saved, feeCents, locked, lockedHint, disabled, problem }: Props) {
  const id = useId();
  const off = disabled || locked;
  const update = (key: number, patch: Partial<ExtraFeeRow>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = (name: string, amountCents: number | null) => onChange([...rows, { key: newRowKey(), name, amountCents }]);
  const total = (feeCents ?? 0) + rows.reduce((sum, row) => sum + (row.amountCents ?? 0), 0);

  return (
    <fieldset className="field service-extras" disabled={off} aria-describedby={`${id}-hint`}>
      <legend>Extra fees</legend>
      {rows.map((row, index) => (
        <div key={row.key} className="service-extra-row">
          <Field label={`Extra fee ${index + 1}`}>
            <TextInput value={row.name} onChange={(name) => update(row.key, { name })} maxLength={MAX_EXTRA_FEE_NAME + 20} />
          </Field>
          <Field label={`Amount of fee ${index + 1}`}>
            <MoneyInput value={row.amountCents} onChange={(amountCents) => update(row.key, { amountCents })} />
          </Field>
          {!locked && (
            <Button variant="ghost" onClick={() => onChange(rows.filter((other) => other.key !== row.key))} aria-label={`Remove extra fee ${index + 1}`}>
              Remove
            </Button>
          )}
        </div>
      ))}
      {!locked && (
        <div className="actions service-extra-add">
          {saved.map((fee) => (
            <Button key={fee.name} onClick={() => add(fee.name, fee.amountCents)}>
              Add {fee.name}
              {fee.amountCents !== null ? ` (${formatMoney(fee.amountCents)})` : ''}
            </Button>
          ))}
          <Button variant="ghost" onClick={() => add('', null)}>
            {saved.length > 0 ? 'Add another fee' : 'Add an extra fee'}
          </Button>
        </div>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      <p id={`${id}-hint`} className="hint field-hint">
        {locked ? (
          lockedHint
        ) : rows.length > 0 ? (
          <>
            Each goes on the invoice as its own line, under the flat fee. Fee and extra fees: {formatMoney(total)}.
          </>
        ) : (
          <>
            For example, out-of-county work. Each goes on the invoice as its own line.
            <More label="More about extra fees">
              Fee names you use often can be saved, with their usual amount, in Settings › Defaults. Costs you pay out,
              such as a records fee, are expenses: record them from the job’s page.
            </More>
          </>
        )}
      </p>
    </fieldset>
  );
}
