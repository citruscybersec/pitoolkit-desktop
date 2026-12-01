// "Showing 100 of 2,840 cases. [Show 100 more]" under a long list, so a
// screen draws the rows the PI looks at, not thousands at once.

import { useCallback, useState } from 'react';

import { Button } from './Button';

/** How many rows a long list shows at first, and how many each "Show more" adds. */
export const LIST_PAGE = 100;

export interface ShowMoreProps {
  /** How many rows are on the screen now. */
  shown: number;
  /** How many there are in all. */
  total: number;
  /** What the rows are, in the plural: `"cases"`. */
  noun: string;
  onMore: () => void;
  /** While more rows are being loaded. */
  busy?: boolean;
}

/** Nothing while every row is shown. */
export function ShowMore({ shown, total, noun, onMore, busy = false }: ShowMoreProps) {
  if (shown >= total) return null;
  const next = Math.min(LIST_PAGE, total - shown);
  return (
    <div className="show-more">
      <p className="muted" role="status">
        Showing {count(shown)} of {count(total)} {noun}.
      </p>
      <Button onClick={onMore} busy={busy} busyLabel="Loading…">
        Show {count(next)} more
      </Button>
    </div>
  );
}

const count = (n: number) => n.toLocaleString('en-US');

/**
 * How many rows to show, starting at `LIST_PAGE`, and a function that shows
 * `LIST_PAGE` more. Starts again from `LIST_PAGE` whenever `resetKey` changes
 * (a new search, another case).
 */
export function useShowMore(resetKey: unknown = null): { limit: number; more: () => void } {
  const [state, setState] = useState({ key: resetKey, limit: LIST_PAGE });
  const limit = Object.is(state.key, resetKey) ? state.limit : LIST_PAGE;
  if (!Object.is(state.key, resetKey)) setState({ key: resetKey, limit: LIST_PAGE });
  const more = useCallback(() => setState((s) => ({ key: s.key, limit: s.limit + LIST_PAGE })), []);
  return { limit, more };
}
