// A set of tick boxes for choosing several labels from a short list, such as
// a case's services or a contact's categories. The boxes flow into columns
// as wide as the space allows.

import { useId, type ReactNode } from 'react';

export interface ChoiceListProps<T extends string> {
  legend: string;
  /** Every choice, in the order shown. */
  options: readonly { value: T; label: string }[];
  /** The chosen values. */
  value: readonly T[];
  /** The chosen values afterwards, in the order of `options`. */
  onChange: (value: T[]) => void;
  hint?: ReactNode;
  disabled?: boolean;
}

export function ChoiceList<T extends string>({ legend, options, value, onChange, hint, disabled }: ChoiceListProps<T>) {
  const id = useId();
  const toggle = (choice: T, on: boolean) => {
    const next = new Set(value);
    if (on) next.add(choice);
    else next.delete(choice);
    onChange(options.map((option) => option.value).filter((option) => next.has(option)));
  };
  return (
    <fieldset className="field" disabled={disabled} aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend>{legend}</legend>
      <div className="choice-list">
        {options.map((option) => (
          <label key={option.value} className="choice">
            <input type="checkbox" checked={value.includes(option.value)} onChange={(event) => toggle(option.value, event.target.checked)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="hint field-hint">
          {hint}
        </p>
      )}
    </fieldset>
  );
}
