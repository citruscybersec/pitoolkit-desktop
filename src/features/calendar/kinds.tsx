// How each kind of date looks: its name, its color (in calendar.css) and a
// small picture, so the color is never the only sign of the kind.
//
// Any kind not listed here, such as one a feature adds later, still gets a
// name made from its id and the plain grey color and dot of "other".

import { EVENT_KIND_LABELS } from './grid';

/** The kinds in the order the legend lists them. */
export const LEGEND_KINDS = ['court_date', 'deadline', 'task', 'reminder', 'event', 'update_due'] as const;

const KNOWN = new Set<string>(LEGEND_KINDS);

/** The name of a kind: "Court date"; for a kind this screen has not met, "license_renewal" becomes "License renewal". */
export function kindLabel(kind: string): string {
  const known = EVENT_KIND_LABELS[kind];
  if (known) return known;
  const words = kind.replace(/[_-]+/g, ' ').trim();
  return words === '' ? 'Other' : words.charAt(0).toUpperCase() + words.slice(1);
}

/** The class that gives a kind its color: `calendar-kind` alone is the grey of "other". */
export function kindClass(kind: string): string {
  return KNOWN.has(kind) ? `calendar-kind calendar-kind-${kind}` : 'calendar-kind';
}

/** The kinds the legend shows: the usual ones, then any other kind among the dates shown. */
export function legendKinds(kinds: Iterable<string>): string[] {
  const extra = [...new Set(kinds)].filter((kind) => !KNOWN.has(kind)).sort();
  return [...LEGEND_KINDS, ...extra];
}

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** A small picture for a kind, in the kind's color. Decoration: the kind is also written or read out. */
export function KindIcon({ kind }: { kind: string }) {
  return (
    <svg className="calendar-kind-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      {kind === 'court_date' ? (
        // A court house: a roof and three columns.
        <path {...STROKE} d="M2 6.5 8 2.5l6 4M3.5 8v5M8 8v5M12.5 8v5M2 14h12" />
      ) : kind === 'deadline' ? (
        // A flag.
        <path {...STROKE} d="M3.5 14.5v-13M3.5 2h9l-2.2 3 2.2 3h-9" />
      ) : kind === 'task' ? (
        // A ticked box.
        <path {...STROKE} d="M2.5 2.5h11v11h-11zM5 8l2.2 2.2L11 6" />
      ) : kind === 'reminder' ? (
        // A bell.
        <path {...STROKE} d="M4 11V7a4 4 0 0 1 8 0v4l1.5 1.5h-11zM6.5 14h3" />
      ) : kind === 'event' ? (
        // A calendar page.
        <path {...STROKE} d="M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3" />
      ) : kind === 'update_due' ? (
        // An envelope.
        <path {...STROKE} d="M2 4h12v8.5H2zM2 4l6 5 6-5" />
      ) : (
        <circle cx="8" cy="8" r="4.5" fill="currentColor" />
      )}
    </svg>
  );
}
