import type { HTMLAttributes } from 'react';

export type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Adds the standard inner spacing. Leave off for a card that holds a table. */
  padded?: boolean;
};

/** A white panel with a border and rounded corners. */
export function Card({ padded = true, className, ...rest }: CardProps) {
  return <div {...rest} className={['card', padded && 'card-padded', className].filter(Boolean).join(' ')} />;
}
