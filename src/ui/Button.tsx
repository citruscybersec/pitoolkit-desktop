import type { ComponentPropsWithRef } from 'react';

import { Link, type LinkProps } from '../app/router';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: ButtonVariant;
  /** Shows `busyLabel` (or the children) and disables the button while an action runs. */
  busy?: boolean;
  busyLabel?: string;
};

const classes = (variant: ButtonVariant, extra?: string) =>
  ['button', `button-${variant}`, extra].filter(Boolean).join(' ');

/** A button. `type` defaults to `"button"`, so it never submits a form by accident. */
export function Button({ variant = 'secondary', busy = false, busyLabel, className, type = 'button', disabled, children, ...rest }: ButtonProps) {
  return (
    <button {...rest} type={type} className={classes(variant, className)} disabled={disabled || busy} aria-busy={busy || undefined}>
      {busy && busyLabel ? busyLabel : children}
    </button>
  );
}

export type ButtonLinkProps = LinkProps & { variant?: ButtonVariant };

/** A link to a route that looks like a button, for actions that open another screen. */
export function ButtonLink({ variant = 'secondary', className, ...rest }: ButtonLinkProps) {
  return <Link {...rest} className={classes(variant, className)} />;
}
