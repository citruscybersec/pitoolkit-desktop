import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

import { formatMoney, parseMoney } from '../lib/format';

interface FieldContextValue {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export interface FieldProps {
  label: string;
  /** Help shown under the control. */
  hint?: ReactNode;
  /** A problem with the value, shown under the control and announced. */
  error?: string | null;
  /** Marks the control as required for screen readers. Check the value yourself before saving. */
  required?: boolean;
  /** One control from this file (TextInput, Select, …). */
  children: ReactNode;
  className?: string;
}

/**
 * A label, one control, and optional hint and error. The control inside is
 * linked to the label automatically; do not give it an `id`.
 */
export function Field({ label, hint, error, required = false, children, className }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <FieldContext.Provider value={{ id, describedBy, invalid: Boolean(error), required }}>
      <div className={['field', className].filter(Boolean).join(' ')}>
        <label htmlFor={id}>{label}</label>
        {children}
        {hint && (
          <p id={hintId} className="hint field-hint">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </FieldContext.Provider>
  );
}

/** Puts fields side by side. */
export function FieldRow({ children }: { children: ReactNode }) {
  return <div className="field-row">{children}</div>;
}

function useFieldProps(extraDescribedBy?: string) {
  const field = useContext(FieldContext);
  if (!field) return { 'aria-describedby': extraDescribedBy };
  return {
    id: field.id,
    'aria-describedby': [field.describedBy, extraDescribedBy].filter(Boolean).join(' ') || undefined,
    'aria-invalid': field.invalid || undefined,
    'aria-required': field.required || undefined,
  };
}

type ValueProps<T, E> = Omit<E, 'value' | 'onChange' | 'id' | 'type'> & {
  value: T;
  onChange: (value: T) => void;
};

export type TextInputProps = ValueProps<string, InputHTMLAttributes<HTMLInputElement>> & {
  type?: 'text' | 'email' | 'tel' | 'url' | 'search';
};

/** A one-line text box. `onChange` receives the text. */
export function TextInput({ value, onChange, type = 'text', ...rest }: TextInputProps) {
  return <input {...rest} {...useFieldProps()} type={type} value={value} onChange={(event) => onChange(event.target.value)} />;
}

export type TextAreaProps = ValueProps<string, TextareaHTMLAttributes<HTMLTextAreaElement>>;

/** A text box for several lines. `onChange` receives the text. */
export function TextArea({ value, onChange, rows = 4, ...rest }: TextAreaProps) {
  return <textarea {...rest} {...useFieldProps()} rows={rows} value={value} onChange={(event) => onChange(event.target.value)} />;
}

export interface SelectOption {
  value: string;
  label: string;
}

export type SelectProps = ValueProps<string, SelectHTMLAttributes<HTMLSelectElement>> & {
  options: readonly SelectOption[];
  /** Adds a first, empty choice with this text, e.g. "Not set". Its value is `""`. */
  placeholder?: string;
};

/** A drop-down list. `onChange` receives the chosen option's value. */
export function Select({ value, onChange, options, placeholder, ...rest }: SelectProps) {
  return (
    <select {...rest} {...useFieldProps()} value={value} onChange={(event) => onChange(event.target.value)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export type DateInputProps = ValueProps<string, InputHTMLAttributes<HTMLInputElement>>;

/** A date. `value` and `onChange` use `YYYY-MM-DD`, or `""` when empty. */
export function DateInput({ value, onChange, ...rest }: DateInputProps) {
  return <input {...rest} {...useFieldProps()} type="date" value={value} onChange={(event) => onChange(event.target.value)} />;
}

/** A local date and time. `value` and `onChange` use `YYYY-MM-DDTHH:MM`, or `""` when empty. */
export function DateTimeInput({ value, onChange, ...rest }: DateInputProps) {
  return (
    <input
      {...rest}
      {...useFieldProps()}
      type="datetime-local"
      step={60}
      value={value.slice(0, 16)}
      onChange={(event) => onChange(event.target.value.slice(0, 16))}
    />
  );
}

export type MoneyInputProps = ValueProps<number | null, InputHTMLAttributes<HTMLInputElement>> & {
  /** Allow amounts below zero, e.g. a discount. */
  allowNegative?: boolean;
};

const centsToText = (cents: number | null) => (cents === null ? '' : formatMoney(cents).replace('$', ''));

/**
 * An amount in dollars. The PI types dollars (`125`, `1,250.50`); `value` and
 * `onChange` are whole cents, or `null` when the box is empty or does not
 * hold an amount. In the second case the box says what is wrong.
 */
export function MoneyInput({ value, onChange, allowNegative = false, onBlur, ...rest }: MoneyInputProps) {
  const [text, setText] = useState(() => centsToText(value));
  const [problem, setProblem] = useState<string | null>(null);
  const emitted = useRef(value);
  const problemId = useId();

  // A new value from outside (a reset, a loaded record) replaces the text.
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setText(centsToText(value));
      setProblem(null);
    }
  }, [value]);

  const change = (next: string) => {
    setText(next);
    const parsed = parseMoney(next);
    let cents: number | null = null;
    if (parsed === 'invalid') {
      setProblem('Enter an amount in dollars and cents, like 125.50.');
    } else if (parsed !== null && parsed < 0 && !allowNegative) {
      setProblem('The amount cannot be below zero.');
    } else {
      setProblem(null);
      cents = parsed;
    }
    emitted.current = cents;
    onChange(cents);
  };

  const fieldProps = useFieldProps(problem ? problemId : undefined);
  return (
    <>
      <div className="input-affix">
        <span className="input-affix-text" aria-hidden="true">
          $
        </span>
        <input
          {...rest}
          {...fieldProps}
          aria-invalid={problem !== null || fieldProps['aria-invalid'] || undefined}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => change(event.target.value)}
          onBlur={(event) => {
            if (problem === null && emitted.current !== null) setText(centsToText(emitted.current));
            onBlur?.(event);
          }}
        />
      </div>
      {problem && (
        <p id={problemId} className="field-error">
          {problem}
        </p>
      )}
    </>
  );
}

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'checked' | 'onChange' | 'type'> & {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: ReactNode;
};

/** A tick box with its label beside it. Used on its own, not inside `Field`. */
export function Checkbox({ label, checked, onChange, hint, id, ...rest }: CheckboxProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="checkbox">
      <label className="choice" htmlFor={inputId}>
        <input
          {...rest}
          id={inputId}
          type="checkbox"
          checked={checked}
          aria-describedby={hint ? `${inputId}-hint` : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{label}</span>
      </label>
      {hint && (
        <p id={`${inputId}-hint`} className="hint checkbox-hint">
          {hint}
        </p>
      )}
    </div>
  );
}
