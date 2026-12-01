// What the calendar was showing, kept for as long as the app is open, so
// leaving the screen and coming back finds the same view and day. Nothing is
// saved: the next start opens on today's month.

export type CalendarView = 'month' | 'week';

export interface CalendarPlace {
  view: CalendarView;
  /** `YYYY-MM-DD`. */
  selected: string;
}

let remembered: CalendarPlace | null = null;

export function rememberedPlace(): CalendarPlace | null {
  return remembered;
}

export function rememberPlace(place: CalendarPlace): void {
  remembered = place;
}

/** Tests start each one from a fresh app. */
export function forgetPlaceForTests(): void {
  remembered = null;
}
