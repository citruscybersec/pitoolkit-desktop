import type { ReactNode } from 'react';

export interface EmptyStateProps {
  /** What is missing, e.g. "No cases yet". */
  title: string;
  /** What the list is for and how to add the first item. */
  children: ReactNode;
  /** Usually the button that adds the first item. */
  action?: ReactNode;
}

/** Shown in place of a list that has nothing in it. */
export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}
