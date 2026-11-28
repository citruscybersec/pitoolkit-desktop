// The places visited inside the app in this session, so a screen's "back"
// link can return to where the PI actually came from.
//
// The browser keeps its own list of hash changes. This mirrors it: each
// entry the app makes is tagged (in `history.state`) with this session's id
// and its position, so going back or forward is recognised as a move along
// the list, not a new visit. "Back" itself is `history.go(-n)`, never a new
// visit, so going back twice never bounces between two screens.

/** A place in the app: the hash path with its query, e.g. `/cases?status=closed`. */
export type Place = string;

interface Tag {
  pitoolkitSession: string;
  index: number;
}

function isTag(value: unknown, session: string): value is Tag {
  if (typeof value !== 'object' || value === null) return false;
  const tag = value as Partial<Tag>;
  return tag.pitoolkitSession === session && typeof tag.index === 'number' && Number.isInteger(tag.index);
}

/**
 * Whether two places are the same screen: the same path whatever the query,
 * or two tabs of the same case. The back link skips such places, so the
 * case's own back link leaves the case rather than walking through its tabs.
 */
export function samePlace(a: Place, b: Place): boolean {
  const pathOf = (place: Place) => place.split('?')[0].replace(/\/+$/, '') || '/';
  const left = pathOf(a);
  const right = pathOf(b);
  if (left === right) return true;
  const caseOf = (path: string) => /^\/cases\/(\d+)(?:\/[^/]+)?$/.exec(path)?.[1] ?? null;
  const leftCase = caseOf(left);
  return leftCase !== null && leftCase === caseOf(right);
}

/** Where "back" goes: the place, and how many steps back in the browser's list it is. */
export interface BackTarget {
  place: Place;
  steps: number;
}

/**
 * The list of places, kept in step with the browser's own. Pure: the caller
 * passes in what the browser says and writes the returned tag back.
 */
export class PlaceHistory {
  private entries: Place[] = [];
  private index = -1;
  private replaceNext = false;

  constructor(readonly session: string) {}

  /** The app has just started at `place`. Anything the browser remembers from before is not this session's. */
  start(place: Place): Tag {
    this.entries = [place];
    this.index = 0;
    this.replaceNext = false;
    return this.tag();
  }

  /** The next change replaces the current entry (a redirect), rather than adding one. */
  expectReplace(): void {
    this.replaceNext = true;
  }

  /**
   * The place changed to `place`; `state` is the browser's `history.state`
   * for the entry now showing. Returns the tag to store on that entry.
   */
  changed(place: Place, state: unknown): Tag {
    if (this.index < 0) return this.start(place);
    if (isTag(state, this.session) && state.index >= 0 && state.index < this.entries.length && this.entries[state.index] === place) {
      // Back or forward to an entry this session made.
      this.index = state.index;
      this.replaceNext = false;
      return this.tag();
    }
    if (this.replaceNext) {
      this.replaceNext = false;
      this.entries[this.index] = place;
      return this.tag();
    }
    if (this.entries[this.index] === place) return this.tag();
    // A new visit: anything that was ahead of here is gone, as in the browser.
    this.entries = [...this.entries.slice(0, this.index + 1), place];
    this.index = this.entries.length - 1;
    return this.tag();
  }

  /** Where "back" from the current place goes, or `null` when the PI did not come from anywhere in the app. */
  backTarget(): BackTarget | null {
    const current = this.entries[this.index];
    if (current === undefined) return null;
    for (let i = this.index - 1; i >= 0; i -= 1) {
      if (!samePlace(this.entries[i], current)) return { place: this.entries[i], steps: this.index - i };
    }
    return null;
  }

  /** For tests: the places, and which one is showing. */
  snapshot(): { entries: Place[]; index: number } {
    return { entries: [...this.entries], index: this.index };
  }

  private tag(): Tag {
    return { pitoolkitSession: this.session, index: this.index };
  }
}

/** Detail screens whose name is cheap to know from the address alone. */
const DETAIL_LABELS: { pattern: RegExp; label: string }[] = [
  { pattern: /^\/cases\/\d+(\/[^/]+)?$/, label: 'Back to the case' },
  { pattern: /^\/contacts\/\d+$/, label: 'Back to the contact' },
  { pattern: /^\/service\/\d+$/, label: 'Back to the service job' },
  { pattern: /^\/surveillance\/\d+$/, label: 'Back to the surveillance session' },
  { pattern: /^\/evidence\/\d+$/, label: 'Back to the evidence item' },
  { pattern: /^\/billing\/invoices\/\d+$/, label: 'Back to the invoice' },
  { pattern: /^\/whats-new$/, label: 'Back to What’s new' },
];

type NavLabel = { label: string; path: string };

// The sidebar's labels come from the feature registry. The component kit must
// not import the registry (that pulls every feature into a loop with the kit,
// and the desktop build then loses a feature at start-up), so the shell hands
// the labels over through this function when it loads.
let navLabelSource: () => readonly NavLabel[] = () => [];

/** Called once by the shell. */
export function setNavLabelSource(source: () => readonly NavLabel[]): void {
  navLabelSource = source;
}

/** The sidebar's labels, or none if the shell has not provided them or they fail. */
export function navLabels(): readonly NavLabel[] {
  try {
    return navLabelSource();
  } catch {
    return [];
  }
}

/**
 * The words on a back link that goes to `place`: "Back to Contacts" for a
 * sidebar screen, "Back to the case" for a case, and just "Back" when the
 * place has no name that is cheap to know.
 */
export function backLabel(place: Place, navItems: readonly { label: string; path: string }[]): string {
  const path = place.split('?')[0].replace(/\/+$/, '') || '/';
  const nav = navItems.find((item) => item.path === path);
  if (nav) return `Back to ${nav.label}`;
  return DETAIL_LABELS.find((entry) => entry.pattern.test(path))?.label ?? 'Back';
}
