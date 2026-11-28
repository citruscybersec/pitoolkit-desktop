import { useRef, type KeyboardEvent } from 'react';

import { Link } from '../app/router';

export interface TabItem {
  id: string;
  label: string;
}

export type TabsProps = {
  tabs: readonly TabItem[];
  /** The id of the tab that is showing. */
  current: string;
  /** Names the set of tabs for screen readers, e.g. "Case sections". */
  label: string;
} & (
  | {
      /** Each tab is a link to its own route (as case tabs are). */
      hrefFor: (id: string) => string;
      onSelect?: never;
    }
  | {
      /** Each tab is a button that switches content on the same screen. */
      onSelect: (id: string) => void;
      hrefFor?: never;
    }
);

/**
 * A row of tabs. With `hrefFor`, the tabs are links and the page marks the
 * current one, so each tab has its own address. With `onSelect`, they follow
 * the tab pattern: arrow keys move between tabs, and the panel you render
 * should have `role="tabpanel"` and `aria-labelledby={tabId(id)}`.
 */
export function Tabs(props: TabsProps) {
  const { tabs, current, label } = props;
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  if (props.hrefFor) {
    const hrefFor = props.hrefFor;
    return (
      <nav className="tabs" aria-label={label}>
        {tabs.map((tab) => (
          <Link key={tab.id} to={hrefFor(tab.id)} className="tab" aria-current={tab.id === current ? 'page' : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
    );
  }

  const onSelect = props.onSelect!;
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    let next: number | null = null;
    if (event.key in moves) next = (index + moves[event.key] + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    onSelect(tabs[next].id);
    buttons.current[next]?.focus();
  };

  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const selected = tab.id === current;
        return (
          <button
            key={tab.id}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="tab"
            id={tabId(tab.id)}
            className="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/** The element id of a button tab, for the panel's `aria-labelledby`. */
export function tabId(id: string): string {
  return `tab-${id}`;
}
