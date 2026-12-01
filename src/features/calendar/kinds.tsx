// How each kind of date looks: its name, its color (in calendar.css) and a
// small picture, so the color is never the only sign of the kind.
//
// Any kind not listed here, such as one a feature adds later, still gets a
// name made from its id and the plain grey color and dot of "other".

import { EVENT_KIND_LABELS } from './grid';

/** The kinds in the order the legend lists them. */
export const LEGEND_KINDS = ['court_date', 'deadline', 'task', 'reminder', 'event', 'meeting', 'training', 'license_renewal', 'update_due'] as const;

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
      ) : kind === 'meeting' ? (
        // Two people.
        <path {...STROKE} d="M5.5 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM1.5 13.5c0-2.2 1.8-4 4-4s4 1.8 4 4M11 7a1.7 1.7 0 1 0 0-3.4M11.5 9.6c1.7.3 3 1.8 3 3.9" />
      ) : kind === 'training' ? (
        // An open book.
        <path {...STROKE} d="M8 4.5c-1.5-1.3-3.5-1.8-6-1.5v9.5c2.5-.3 4.5.2 6 1.5 1.5-1.3 3.5-1.8 6-1.5V3c-2.5-.3-4.5.2-6 1.5zM8 4.5v9" />
      ) : kind === 'license_renewal' ? (
        // An identity card.
        <path {...STROKE} d="M1.5 3.5h13v9h-13zM5.5 8.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM3.5 11c.4-1 1.1-1.5 2-1.5s1.6.5 2 1.5M9.5 6.5h3M9.5 9h3" />
      ) : kind === 'update_due' ? (
        // An envelope.
        <path {...STROKE} d="M2 4h12v8.5H2zM2 4l6 5 6-5" />
      ) : (
        <circle cx="8" cy="8" r="4.5" fill="currentColor" />
      )}
    </svg>
  );
}
