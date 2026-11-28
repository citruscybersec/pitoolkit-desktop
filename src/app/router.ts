// Hash routing: the path lives after `#`, e.g. `#/cases/12/files`. A query
// may follow the path inside the hash: `#/cases?status=closed`.

import { createElement, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';

import { PlaceHistory, type BackTarget, type Place } from './history';

export interface Route {
  /** The path without the `#` or any query, always starting with `/`. */
  path: string;
  /** The query after `?` inside the hash. */
  query: URLSearchParams;
}

function currentHash(): string {
  return typeof window === 'undefined' ? '' : window.location.hash;
}

/** Splits a hash (`#/a/b?x=1`) into path and query. */
export function parseHash(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryAt = raw.indexOf('?');
  const pathPart = queryAt === -1 ? raw : raw.slice(0, queryAt);
  const path = pathPart === '' ? '/' : pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  return { path, query: new URLSearchParams(queryAt === -1 ? '' : raw.slice(queryAt + 1)) };
}

/** The place a hash stands for: its path and query, e.g. `/cases?status=closed`. */
export function placeOf(hash: string): Place {
  const { path, query } = parseHash(hash);
  const text = query.toString();
  return text === '' ? path : `${path}?${text}`;
}

// The places visited in this session (see history.ts). Kept up to date by a
// listener added when this file loads, so it has seen each change before any
// screen renders for it.
const places = new PlaceHistory(Math.random().toString(36).slice(2));

function tagCurrentEntry(tag: object) {
  try {
    window.history.replaceState({ ...(window.history.state ?? {}), ...tag }, '');
  } catch {
    // Without the tag, going back to this entry later counts as a new visit: still usable.
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && window.history) {
  tagCurrentEntry(places.start(placeOf(currentHash())));
  window.addEventListener('hashchange', () => {
    tagCurrentEntry(places.changed(placeOf(currentHash()), window.history.state));
  });
}

/** Where a back link should go: the place the PI came from in this session, or `null` if none. */
export function backTarget(): BackTarget | null {
  return places.backTarget();
}

/** Goes back to `target`, as the browser's own back would: no new visit is added. */
export function goBack(target: BackTarget): void {
  window.history.go(-target.steps);
}

/** Goes to `path` (which may include a `?query`). `replace` swaps the current history entry instead of adding one. */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const target = `#${path.startsWith('/') ? path : `/${path}`}`;
  if (options.replace) {
    const url = new URL(window.location.href);
    url.hash = target;
    // Only a real change fires `hashchange`; replacing with the same address changes nothing.
    if (url.hash !== window.location.hash) places.expectReplace();
    window.location.replace(url.toString());
  } else {
    window.location.hash = target;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** The current route; the component re-renders when it changes. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, currentHash, () => '');
  // The hash string is the stable snapshot; parsing it is cheap.
  return parseHash(hash);
}

const splitPath = (path: string) => path.split('?')[0].split('/').filter((part) => part !== '');

/**
 * Matches `path` against `pattern` (`/contacts/:id`). Returns the decoded
 * parameters, or `null` if it does not match. A trailing slash is ignored.
 */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = splitPath(pattern);
  const have = splitPath(path);
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i += 1) {
    if (want[i].startsWith(':')) {
      let value: string;
      try {
        value = decodeURIComponent(have[i]);
      } catch {
        return null;
      }
      params[want[i].slice(1)] = value;
    } else if (want[i] !== have[i]) {
      return null;
    }
  }
  return params;
}

/**
 * Orders patterns so the most specific is tried first: at the first segment
 * where they differ, a fixed word beats a `:param`. So `/contacts/new` is
 * matched before `/contacts/:id`.
 */
export function compareRoutePatterns(a: string, b: string): number {
  const left = splitPath(a);
  const right = splitPath(b);
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const leftParam = left[i].startsWith(':');
    const rightParam = right[i].startsWith(':');
    if (leftParam !== rightParam) return leftParam ? 1 : -1;
  }
  return right.length - left.length;
}

/** The `href` for a route path. */
export function hrefFor(path: string): string {
  return `#${path.startsWith('/') ? path : `/${path}`}`;
}

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  /** A route path, e.g. `/cases/12/files`. */
  to: string;
  children?: ReactNode;
};

/** A link to a route. Renders an ordinary `<a>`, so it works by keyboard and screen reader. */
export function Link({ to, children, ...rest }: LinkProps) {
  return createElement('a', { ...rest, href: hrefFor(to) }, children);
}
