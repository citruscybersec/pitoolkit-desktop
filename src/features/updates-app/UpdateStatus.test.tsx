// The sidebar's update row and the dialog it opens, in each state: drawn
// with React's server renderer, and clicked through with React's real client
// renderer in the small test DOM. Settings' own words are checked too.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import { RELEASES_PAGE } from '../../lib/updates';
import type { UpdateState, UpdateStore } from './store';
import { UpdateSettings } from './UpdateSettings';
import { UpdateStatus } from './UpdateStatus';

const update = { version: '0.4.0', currentVersion: '0.3.0', notes: '### New\n- Restore from a backup.\n\n<b>bold</b>' };

function storeIn(state: UpdateState): UpdateStore & { laters: number; setState(next: UpdateState): void } {
  const nothing = async () => undefined;
  const listeners = new Set<() => void>();
  const store = {
    laters: 0,
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    startCheck: nothing,
    checkNow: nothing,
    updateNow: nothing,
    installNow: nothing,
    later: () => {
      store.laters += 1;
    },
    show: () => undefined,
    setState(next: UpdateState) {
      state = next;
      for (const listener of [...listeners]) listener();
    },
  };
  return store;
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&rsquo;/g, '’').replace(/\s+/g, ' ').trim();
/** The row, with its dialog open. */
const dialog = (state: UpdateState) => renderToStaticMarkup(<UpdateStatus store={storeIn(state)} initiallyOpen />);
const row = (state: UpdateState) => renderToStaticMarkup(<UpdateStatus store={storeIn(state)} />);
const settings = (state: UpdateState) => text(renderToStaticMarkup(<UpdateSettings store={storeIn(state)} />));

describe('the row', () => {
  it('shows nothing when there is nothing to say', () => {
    for (const state of [
      { phase: 'idle' },
      { phase: 'checking', manual: false },
      { phase: 'current', manual: true },
      { phase: 'check-failed', problem: 'offline', message: 'x' },
    ] as UpdateState[]) {
      expect(row(state)).toBe('');
    }
  });

  it('says the state in words, with a dot that only supports them', () => {
    const cases: [UpdateState, string, string][] = [
      [{ phase: 'available', update, hidden: false }, 'Update available', 'green'],
      // "Later" no longer hides anything.
      [{ phase: 'available', update, hidden: true }, 'Update available', 'green'],
      [{ phase: 'downloading', update, progress: { downloaded: 40, total: 100 } }, 'Downloading update… 40%', 'green'],
      [{ phase: 'downloading', update, progress: { downloaded: 40, total: null } }, 'Downloading update…', 'green'],
      [{ phase: 'ready', update, hidden: false }, 'Update downloaded', 'green'],
      [{ phase: 'installing', update }, 'Installing update…', 'green'],
      [{ phase: 'failed', update, problem: 'offline', message: '', hidden: false, downloaded: false }, 'Update not installed', 'amber'],
    ];
    for (const [state, label, tone] of cases) {
      const html = row(state);
      expect(text(html)).toBe(label);
      expect(html).toContain(`sidebar-dot sidebar-dot-${tone}`);
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('role="status"');
      // The accessible name says the state (without a percentage that changes all the time).
      expect(html).toContain(`aria-label="${label.replace(/ \d+%$/, '')}"`);
    }
  });

  it('does not open the dialog by itself', () => {
    expect(row({ phase: 'available', update, hidden: false })).not.toContain('Update now');
  });
});

describe('the dialog', () => {
  it('gives the version, what changed, and the two buttons', () => {
    const html = dialog({ phase: 'available', update, hidden: false });
    expect(text(html)).toContain('PIToolkit 0.4.0 is available');
    expect(text(html)).toContain('You have version 0.3.0');
    expect(text(html)).toContain('Your records and case files are kept');
    expect(text(html)).toContain('opens again by itself');
    expect(html).toContain('<h3>New</h3>');
    expect(html).toContain('<li>Restore from a backup.</li>');
    // Notes from the internet are text, never markup.
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toMatch(/>Update now<\/button>/);
    expect(html).toMatch(/>Later<\/button>/);
  });

  it('shows the download, then asks before closing', () => {
    const downloading = dialog({ phase: 'downloading', update, progress: { downloaded: 2 * 1024 * 1024, total: 8 * 1024 * 1024 } });
    expect(text(downloading)).toContain('Downloading the update… 2.0 MB of 8.0 MB');
    expect(downloading).toMatch(/<progress[^>]*value="25"/);

    const ready = text(dialog({ phase: 'ready', update, hidden: false }));
    expect(ready).toContain('PIToolkit closes, installs version 0.4.0 and opens again by itself');
    expect(ready).toContain('Your records and case files are kept');
    expect(ready).toContain('unsaved text is lost when PIToolkit closes');
    expect(ready).toContain('Close PIToolkit and install');

    const installing = text(dialog({ phase: 'installing', update }));
    expect(installing).toContain('PIToolkit is closing to install version 0.4.0');
    expect(installing).toContain('Your records and case files are kept');
  });

  it('says why it failed, that nothing changed, and how to update by hand', () => {
    const html = dialog({ phase: 'failed', update, problem: 'signature', message: '', hidden: false, downloaded: false });
    expect(text(html)).toContain('PIToolkit 0.4.0 was not installed');
    expect(text(html)).toContain('did not pass PIToolkit’s safety check');
    expect(text(html)).toContain('You are still using version 0.3.0');
    expect(html).toContain(`value="${RELEASES_PAGE}"`);
    expect(html).toContain('readOnly');
    expect(html).toMatch(/>Try again<\/button>/);

    const noKey = dialog({ phase: 'failed', update, problem: 'no-key', message: '', hidden: false, downloaded: false });
    expect(noKey).not.toMatch(/>Try again<\/button>/);
    expect(noKey).toContain(`value="${RELEASES_PAGE}"`);
  });
});

describe('clicking the row', () => {
  let dom: ReturnType<typeof installTestDom>;
  let container: TestElement;
  let root: Root;
  const g = globalThis as Record<string, unknown>;
  let savedHTMLElement: unknown;

  beforeEach(() => {
    dom = installTestDom();
    // Just enough of <dialog> for the Dialog component.
    const proto = TestElement.prototype as unknown as Record<string, unknown>;
    proto.showModal = function (this: { open: boolean }) {
      this.open = true;
    };
    proto.close = function (this: { open: boolean }) {
      this.open = false;
    };
    proto.querySelector = () => null;
    proto.querySelectorAll = () => [];
    savedHTMLElement = g.HTMLElement;
    g.HTMLElement = TestElement;
    container = dom.win.document.createElement('div');
    dom.win.document.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    dom.remove();
    g.HTMLElement = savedHTMLElement;
  });

  it('opens the dialog; "Later" closes it and the row stays', async () => {
    const store = storeIn({ phase: 'available', update, hidden: false });
    await act(async () => root.render(<UpdateStatus store={store} />));
    expect(textOf(container)).toBe('Update available');

    await act(async () => findByText(container, 'button', 'Update available')!.click());
    expect(textOf(container)).toContain('PIToolkit 0.4.0 is available');

    await act(async () => findByText(container, 'button', 'Later')!.click());
    expect(store.laters).toBe(1);
    store.setState({ phase: 'available', update, hidden: true });
    await act(async () => undefined);
    expect(textOf(container)).toBe('Update available');
  });

  it('opens again when Settings asks to show the update after "Later"', async () => {
    const store = storeIn({ phase: 'available', update, hidden: true });
    await act(async () => root.render(<UpdateStatus store={store} />));
    expect(textOf(container)).not.toContain('Update now');
    await act(async () => store.setState({ phase: 'available', update, hidden: false }));
    expect(textOf(container)).toContain('Update now');
  });

  it('appears when a new version is found, without opening', async () => {
    const store = storeIn({ phase: 'checking', manual: false });
    await act(async () => root.render(<UpdateStatus store={store} />));
    expect(textOf(container)).toBe('');
    await act(async () => store.setState({ phase: 'available', update, hidden: false }));
    expect(textOf(container)).toBe('Update available');
  });
});

describe('Settings › About › Updates', () => {
  it('says what a check found', () => {
    expect(settings({ phase: 'current', manual: true })).toContain(`PIToolkit is up to date. Version ${__APP_VERSION__} is the newest.`);
    expect(settings({ phase: 'available', update, hidden: false })).toContain('Version 0.4.0 is available.');
    const hidden = settings({ phase: 'available', update, hidden: true });
    expect(hidden).toContain('You chose to update later.');
    expect(hidden).toContain('Show the update');
    const failed = settings({ phase: 'check-failed', problem: 'offline', message: 'error sending request' });
    expect(failed).toContain('Could not check for updates.');
    expect(failed).toContain('connected to the internet');
  });

  it('has the button, the tick box, and says what is sent', () => {
    const page = settings({ phase: 'idle' });
    expect(page).toContain('Check for updates');
    expect(page).toContain('Check for updates when PIToolkit starts');
    expect(page).toContain('Asks GitHub for the newest version number.');
    expect(page).toContain('Nothing about you or your records is sent.');
    // The detail is behind More, but still on the page.
    expect(page).toContain('this computer’s internet address');
    expect(page).toContain('never installed until you choose');
  });
});
