import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

export type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'checked' | 'onChange' | 'type' | 'role'> & {
  /** The name of what it switches, e.g. "Billing". */
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** One line under the name, read as the switch's description. */
  hint?: ReactNode;
};

/**
 * An on/off switch with its name and a line of description, for a choice
 * that applies at once (no Save button). Underneath it is a real checkbox
 * with the switch role, so Space turns it on and off and screen readers say
 * "on" or "off". The words On and Off show beside it, so colour is never the
 * only sign.
 */
export function Switch({ label, checked, onChange, hint, id, className, ...rest }: SwitchProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  const nameId = `${inputId}-name`;
  return (
    <div className={className ? `switch ${className}` : 'switch'}>
      <label className="switch-label" htmlFor={inputId}>
        <span className="switch-text">
          <span id={nameId} className="switch-name">
            {label}
          </span>
          {hint && (
            <span id={hintId} className="hint switch-hint">
              {hint}
            </span>
          )}
        </span>
        <span className="switch-control">
          <span className="switch-state" aria-hidden="true">
            {checked ? 'On' : 'Off'}
          </span>
          <input
            {...rest}
            id={inputId}
            type="checkbox"
            role="switch"
            checked={checked}
            // Named by the name alone; the line under it is its description.
            aria-labelledby={nameId}
            aria-describedby={hint ? hintId : undefined}
            onChange={(event) => onChange(event.target.checked)}
          />
        </span>
      </label>
    </div>
  );
}
