// The two kinds of box the password screens need and the kit lacks: a
// password with Show/Hide, and a box for a recovery key. Both are built like
// the kit's `Field` (label, hint, error, linked for screen readers) and use
// its classes. Neither lets the browser remember, suggest or spell-check
// what is typed.

import { useId, useState, type ReactNode, type RefObject } from 'react';

interface BoxProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** `current-password` for the password that opens the records, `new-password` for a new one. */
  purpose?: 'current-password' | 'new-password';
}

function useIds(hint: ReactNode, error: string | null | undefined) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return { id, hintId, errorId, describedBy };
}

function Under({ hint, error, hintId, errorId }: { hint: ReactNode; error?: string | null; hintId: string; errorId: string }) {
  return (
    <>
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
    </>
  );
}

/** A password box with a Show/Hide button beside it. */
export function PasswordField({ label, value, onChange, hint, error, disabled, autoFocus, inputRef, purpose = 'new-password' }: BoxProps) {
  const { id, hintId, errorId, describedBy } = useIds(hint, error);
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="lock-password">
        <input
          id={id}
          ref={inputRef}
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          autoComplete={purpose}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          autoFocus={autoFocus}
        />
        <button
          type="button"
          className="button button-ghost lock-password-toggle"
          aria-pressed={shown}
          aria-controls={id}
          title={shown ? 'Hide what is typed' : 'Show what is typed'}
          onClick={() => setShown((was) => !was)}
          disabled={disabled}
        >
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      <Under hint={hint} error={error} hintId={hintId} errorId={errorId} />
    </div>
  );
}

/**
 * A box for the recovery key, or its last two groups, in the monospace font.
 * `lines` makes it a box of that many lines, so the whole key can be seen;
 * Enter still sends the form.
 */
export function KeyField({
  label,
  value,
  onChange,
  hint,
  error,
  disabled,
  autoFocus,
  inputRef,
  lines,
}: Omit<BoxProps, 'purpose' | 'inputRef'> & { inputRef?: RefObject<HTMLInputElement | HTMLTextAreaElement | null>; lines?: number }) {
  const { id, hintId, errorId, describedBy } = useIds(hint, error);
  if (lines !== undefined) {
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <textarea
          id={id}
          ref={inputRef as RefObject<HTMLTextAreaElement | null>}
          rows={lines}
          className="lock-key-input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          autoFocus={autoFocus}
        />
        <Under hint={hint} error={error} hintId={hintId} errorId={errorId} />
      </div>
    );
  }
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef as RefObject<HTMLInputElement | null>}
        type="text"
        className="lock-key-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled}
        autoFocus={autoFocus}
      />
      <Under hint={hint} error={error} hintId={hintId} errorId={errorId} />
    </div>
  );
}
