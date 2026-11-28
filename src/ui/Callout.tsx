import type { ReactNode } from 'react';

export interface CalloutProps {
  /** `info` for notes, `warning` for problems the PI must act on. */
  tone?: 'info' | 'warning';
  children: ReactNode;
  /** A button shown on the right, e.g. "Try again". */
  action?: ReactNode;
}

/**
 * A highlighted message. Warnings are announced to screen readers straight
 * away (`role="alert"`); notes politely (`role="status"`).
 */
export function Callout({ tone = 'info', children, action }: CalloutProps) {
  return (
    <div className={`callout callout-${tone}`} role={tone === 'warning' ? 'alert' : 'status'}>
      <div className="callout-body">{children}</div>
      {action}
    </div>
  );
}
