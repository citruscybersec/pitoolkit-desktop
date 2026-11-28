import { useId, useState, type ReactNode } from 'react';

export interface MoreProps {
  /** The detail, revealed in place when the PI chooses More. */
  children: ReactNode;
  /**
   * The name screen readers hear, for the few places where "More" alone is
   * unclear, e.g. "More about backups". It should start with "More"; while
   * open, that word is read as "Less". The visible text stays More or Less.
   */
  label?: string;
  /**
   * The detail holds block content (paragraphs, lists). Then `More` must not
   * sit inside a `<p>`: put the short line and `More` in a `<div>`.
   */
  block?: boolean;
}

/**
 * A short line's longer explanation, hidden until asked for. Put it at the
 * end of the line: `<p className="hint">Backups are made only when you choose
 * Back up now. <More>…</More></p>`. The control reads More, then Less.
 */
export function More({ children, label, block = false }: MoreProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const detailId = `${id}-more`;
  const name = label && open ? label.replace(/^More\b/, 'Less') : label;
  const Detail = block ? 'div' : 'span';
  return (
    <>
      {' '}
      <button
        type="button"
        className="link more-toggle"
        aria-expanded={open}
        aria-controls={detailId}
        aria-label={name}
        onClick={() => setOpen((was) => !was)}
      >
        {open ? 'Less' : 'More'}
      </button>
      <Detail id={detailId} className="more-detail" hidden={!open}>
        {children}
      </Detail>
    </>
  );
}
