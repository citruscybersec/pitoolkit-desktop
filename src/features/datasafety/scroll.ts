// Moving to a heading further down Settings, by keyboard as well as by mouse.

/** The id of the "Change the location of several cases" heading. */
export const LOCATION_CHANGE_HEADING = 'datasafety-location-change-heading';

/** Scrolls to the heading with this id and moves the keyboard focus to it. */
export function scrollToHeading(headingId: string): void {
  const heading = document.getElementById(headingId);
  if (!heading) return;
  heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}
