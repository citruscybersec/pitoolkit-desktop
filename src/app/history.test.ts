import { describe, expect, it } from 'vitest';

import { backLabel, PlaceHistory, samePlace } from './history';
import { backLink } from '../ui/PageHeader';

/**
 * A stand-in for the browser's own list of entries, wired to a PlaceHistory
 * the way router.ts wires the real one: every change of place is reported
 * with the entry's state, and the returned tag is stored on the entry.
 */
class FakeBrowser {
  entries: { place: string; state: unknown }[] = [];
  index = 0;
  places: PlaceHistory;

  constructor(start: string, session = 's1', keptState: unknown = null) {
    this.places = new PlaceHistory(session);
    this.entries = [{ place: start, state: keptState }];
    this.entries[0].state = this.places.start(start);
  }

  private report() {
    const entry = this.entries[this.index];
    entry.state = this.places.changed(entry.place, entry.state);
  }

  /** A link or `navigate(place)`. Like the browser, the same address adds nothing. */
  visit(place: string) {
    if (this.entries[this.index].place === place) return;
    this.entries = [...this.entries.slice(0, this.index + 1), { place, state: null }];
    this.index += 1;
    this.report();
  }

  /** `navigate(place, { replace: true })`, as a redirect does. */
  redirect(place: string) {
    if (this.entries[this.index].place === place) return;
    this.places.expectReplace();
    this.entries[this.index] = { place, state: null };
    this.report();
  }

  go(steps: number) {
    const next = this.index + steps;
    if (next < 0 || next >= this.entries.length) return;
    const changed = this.entries[next].place !== this.entries[this.index].place;
    this.index = next;
    if (changed) this.report();
  }

  /** What the back link in the page header does. */
  pressBack(fallback: string) {
    const target = this.places.backTarget();
    if (target) this.go(-target.steps);
    else this.redirect(fallback);
  }

  get here() {
    return this.entries[this.index].place;
  }
}

describe('where back goes', () => {
  it('is nowhere on a fresh start, so the screen falls back to its fixed place', () => {
    const browser = new FakeBrowser('/contacts/4');
    expect(browser.places.backTarget()).toBeNull();
    browser.pressBack('/contacts');
    expect(browser.here).toBe('/contacts');
    // Going up replaced the contact, so there is still nowhere to go back to.
    expect(browser.places.backTarget()).toBeNull();
    expect(browser.entries.map((entry) => entry.place)).toEqual(['/contacts']);
  });

  it('returns from B to A', () => {
    const browser = new FakeBrowser('/cases/12/people');
    browser.visit('/contacts/4');
    expect(browser.places.backTarget()).toEqual({ place: '/cases/12/people', steps: 1 });
    browser.pressBack('/contacts');
    expect(browser.here).toBe('/cases/12/people');
  });

  it('goes further back when pressed twice, never bouncing between two screens', () => {
    const browser = new FakeBrowser('/cases');
    browser.visit('/cases/12/overview');
    browser.visit('/service/3');
    browser.pressBack('/service');
    expect(browser.here).toBe('/cases/12/overview');
    browser.pressBack('/cases');
    expect(browser.here).toBe('/cases');
    expect(browser.places.backTarget()).toBeNull();
    // Nothing was added on the way: going forward still works as in the browser.
    browser.go(1);
    expect(browser.here).toBe('/cases/12/overview');
    expect(browser.places.backTarget()).toEqual({ place: '/cases', steps: 1 });
  });

  it('returns to the tab of the case the PI came from, and leaves the case in one step', () => {
    const browser = new FakeBrowser('/cases');
    browser.visit('/cases/12/overview');
    browser.visit('/cases/12/files');
    browser.visit('/cases/12/people');
    browser.visit('/contacts/4');
    browser.pressBack('/contacts');
    expect(browser.here).toBe('/cases/12/people');
    // The case's own back link skips its other tabs.
    expect(browser.places.backTarget()).toEqual({ place: '/cases', steps: 3 });
    browser.pressBack('/cases');
    expect(browser.here).toBe('/cases');
  });

  it('treats a redirect as one place, not two', () => {
    const browser = new FakeBrowser('/');
    browser.redirect('/today');
    browser.visit('/cases/12');
    browser.redirect('/cases/12/overview');
    browser.visit('/contacts/4');
    expect(browser.entries.map((entry) => entry.place)).toEqual(['/today', '/cases/12/overview', '/contacts/4']);
    browser.pressBack('/contacts');
    expect(browser.here).toBe('/cases/12/overview');
    expect(browser.places.backTarget()).toEqual({ place: '/today', steps: 1 });
  });

  it('counts the same place visited twice in a row once', () => {
    const browser = new FakeBrowser('/cases');
    browser.visit('/contacts/4');
    browser.visit('/contacts/4');
    // Reported twice by the screen, as a re-render might.
    browser.places.changed('/contacts/4', browser.entries[browser.index].state);
    expect(browser.places.snapshot()).toEqual({ entries: ['/cases', '/contacts/4'], index: 1 });
    browser.pressBack('/contacts');
    expect(browser.here).toBe('/cases');
  });

  it('skips a list filtered differently, which is the same screen', () => {
    const browser = new FakeBrowser('/today');
    browser.visit('/cases');
    browser.visit('/cases?status=closed');
    expect(browser.places.backTarget()).toEqual({ place: '/today', steps: 2 });
    browser.visit('/cases/7/overview');
    // Back to the list as it was filtered.
    expect(browser.places.backTarget()).toEqual({ place: '/cases?status=closed', steps: 1 });
  });

  it('forgets what was ahead after going back and then somewhere new', () => {
    const browser = new FakeBrowser('/cases');
    browser.visit('/contacts/4');
    browser.pressBack('/contacts');
    browser.visit('/service/3');
    expect(browser.places.snapshot()).toEqual({ entries: ['/cases', '/service/3'], index: 1 });
    expect(browser.places.backTarget()).toEqual({ place: '/cases', steps: 1 });
  });

  it('follows the browser’s own back and forward', () => {
    const browser = new FakeBrowser('/cases');
    browser.visit('/cases/12/people');
    browser.visit('/contacts/4');
    browser.go(-1);
    expect(browser.places.backTarget()).toEqual({ place: '/cases', steps: 1 });
    browser.go(1);
    expect(browser.places.backTarget()).toEqual({ place: '/cases/12/people', steps: 1 });
  });

  it('does not trust entries left by an earlier start of the app', () => {
    // The page was reloaded: the browser keeps a tag from the last session.
    const browser = new FakeBrowser('/contacts/4', 'new', { pitoolkitSession: 'old', index: 3 });
    expect(browser.places.backTarget()).toBeNull();
    // An entry from before the reload counts as a new visit, not a known place.
    browser.entries = [{ place: '/cases', state: { pitoolkitSession: 'old', index: 2 } }, ...browser.entries];
    browser.index = 1;
    browser.go(-1);
    expect(browser.places.snapshot()).toEqual({ entries: ['/contacts/4', '/cases'], index: 1 });
  });

  it('does not mistake a tag that points at a different place for going back', () => {
    const places = new PlaceHistory('s');
    places.start('/cases');
    const tag = places.changed('/contacts/4', null);
    expect(tag).toEqual({ pitoolkitSession: 's', index: 1 });
    // A tag for index 0, but the place is not the one recorded there.
    places.changed('/service/3', { pitoolkitSession: 's', index: 0 });
    expect(places.snapshot()).toEqual({ entries: ['/cases', '/contacts/4', '/service/3'], index: 2 });
  });
});

describe('samePlace', () => {
  it('matches the same path whatever the query, and tabs of one case', () => {
    expect(samePlace('/cases', '/cases?status=closed')).toBe(true);
    expect(samePlace('/cases/12/overview', '/cases/12/people')).toBe(true);
    expect(samePlace('/cases/12', '/cases/12/people')).toBe(true);
    expect(samePlace('/cases/12/people', '/cases/13/people')).toBe(false);
    expect(samePlace('/cases', '/cases/12/people')).toBe(false);
    expect(samePlace('/contacts/4', '/contacts/5')).toBe(false);
  });
});

describe('the back link’s words', () => {
  const nav = [
    { label: 'Contacts', path: '/contacts' },
    { label: 'Cases', path: '/cases' },
  ];

  it('names the place when that is cheap to know', () => {
    expect(backLabel('/cases/12/people', nav)).toBe('Back to the case');
    expect(backLabel('/contacts', nav)).toBe('Back to Contacts');
    expect(backLabel('/cases?status=closed', nav)).toBe('Back to Cases');
    expect(backLabel('/service/3', nav)).toBe('Back to the service job');
    expect(backLabel('/billing/invoices/2', nav)).toBe('Back to the invoice');
    expect(backLabel('/intake', nav)).toBe('Back');
  });

  it('keeps the screen’s own words when back goes to its fixed place, or nowhere', () => {
    const back = { to: '/contacts', label: 'Contacts' };
    expect(backLink(back, null, nav)).toEqual({ to: '/contacts', label: 'Contacts', came: false });
    expect(backLink(back, { place: '/contacts', steps: 1 }, nav)).toEqual({ to: '/contacts', label: 'Contacts', came: true });
    expect(backLink(back, { place: '/cases/12/people', steps: 1 }, nav)).toEqual({
      to: '/cases/12/people',
      label: 'Back to the case',
      came: true,
    });
  });
});
