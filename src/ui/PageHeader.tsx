import type { MouseEvent, ReactNode } from 'react';

import { backLabel, navLabels } from '../app/history';
import { backTarget, goBack, Link, navigate, useRoute } from '../app/router';

export interface PageHeaderProps {
  title: ReactNode;
  /** A line of detail under the title. */
  meta?: ReactNode;
  /** Buttons on the right. */
  actions?: ReactNode;
  /**
   * The back link above the title. It returns to where the PI came from in
   * the app; this is where it goes when they did not come from anywhere
   * (the app has just started), e.g. `{ to: '/cases', label: 'All cases' }`.
   */
  back?: { to: string; label: string };
  /**
   * For a screen with no fixed place to go back to (a sidebar screen): show
   * a back link only when the PI came here from another screen.
   */
  backIfCame?: boolean;
}

/** What a back link shows and does. Exported for tests. */
export function backLink(
  back: { to: string; label: string },
  target: { place: string; steps: number } | null,
  navItems: readonly { label: string; path: string }[],
): { to: string; label: string; came: boolean } {
  if (target === null) return { to: back.to, label: back.label, came: false };
  return { to: target.place, label: target.place === back.to ? back.label : backLabel(target.place, navItems), came: true };
}

/** The title block at the top of a screen. Renders the screen's only `<h1>`. */
export function PageHeader({ title, meta, actions, back, backIfCame = false }: PageHeaderProps) {
  // Re-render on every change of place, so the back link is never stale.
  useRoute();
  const target = back || backIfCame ? backTarget() : null;
  const navItems = navLabels();
  const link = back
    ? backLink(back, target, navItems)
    : target
      ? { to: target.place, label: backLabel(target.place, navItems), came: true }
      : null;

  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (target) {
      // The browser's own back: going back again goes further back, never in a loop.
      goBack(target);
    } else if (back) {
      // Nowhere to go back to: go up instead, in place of this screen, so the
      // next "back" does not return here.
      navigate(back.to, { replace: true });
    }
  };

  return (
    <>
      {link && (
        <Link to={link.to} className="link back" onClick={follow}>
          ← {link.label}
        </Link>
      )}
      <header className="page-header">
        <div>
          <h1>{title}</h1>
          {meta !== undefined && meta !== '' && <p className="meta">{meta}</p>}
        </div>
        {actions && <div className="page-header-actions">{actions}</div>}
      </header>
    </>
  );
}
