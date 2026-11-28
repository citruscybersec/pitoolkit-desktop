// What the notice and Settings say in each state, drawn with React's server
// renderer and a store held in that state.

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RELEASES_PAGE } from '../../lib/updates';
import type { UpdateState, UpdateStore } from './store';
import { UpdateNotice } from './UpdateNotice';
import { UpdateSettings } from './UpdateSettings';

const update = { version: '0.4.0', currentVersion: '0.3.0', notes: '### New\n- Restore from a backup.\n\n<b>bold</b>' };

function storeIn(state: UpdateState): UpdateStore {
  const nothing = async () => undefined;
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    startCheck: nothing,
    checkNow: nothing,
    updateNow: nothing,
    installNow: nothing,
    later: () => undefined,
    show: () => undefined,
  };
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&rsquo;/g, '’').replace(/\s+/g, ' ').trim();
const notice = (state: UpdateState) => renderToStaticMarkup(<UpdateNotice store={storeIn(state)} />);
const settings = (state: UpdateState) => text(renderToStaticMarkup(<UpdateSettings store={storeIn(state)} />));

describe('the notice', () => {
  it('shows nothing when there is nothing to say', () => {
    for (const state of [
      { phase: 'idle' },
      { phase: 'checking', manual: false },
      { phase: 'current', manual: true },
      { phase: 'check-failed', problem: 'offline', message: 'x' },
      { phase: 'available', update, hidden: true },
    ] as UpdateState[]) {
      expect(notice(state)).toBe('');
    }
  });

  it('gives the version, what changed, and the two buttons', () => {
    const html = notice({ phase: 'available', update, hidden: false });
    expect(text(html)).toContain('PIToolkit 0.4.0 is available');
    expect(text(html)).toContain('You have version 0.3.0');
    expect(html).toContain('<h3>New</h3>');
    expect(html).toContain('<li>Restore from a backup.</li>');
    // Notes from the internet are text, never markup.
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toMatch(/>Update now<\/button>/);
    expect(html).toMatch(/>Later<\/button>/);
  });

  it('shows the download, then asks before closing', () => {
    const downloading = notice({ phase: 'downloading', update, progress: { downloaded: 2 * 1024 * 1024, total: 8 * 1024 * 1024 } });
    expect(text(downloading)).toContain('Downloading the update… 2.0 MB of 8.0 MB');
    expect(downloading).toMatch(/<progress[^>]*value="25"/);

    const ready = text(notice({ phase: 'ready', update, hidden: false }));
    expect(ready).toContain('PIToolkit closes, installs version 0.4.0 and opens again by itself');
    expect(ready).toContain('Finish and save anything you are typing first');
    expect(ready).toContain('Close PIToolkit and install');

    expect(text(notice({ phase: 'installing', update }))).toContain('PIToolkit is closing to install version 0.4.0');
  });

  it('says why it failed, that nothing changed, and how to update by hand', () => {
    const html = notice({ phase: 'failed', update, problem: 'signature', message: '', hidden: false, downloaded: false });
    expect(text(html)).toContain('PIToolkit 0.4.0 was not installed');
    expect(text(html)).toContain('did not pass PIToolkit’s safety check');
    expect(text(html)).toContain('PIToolkit has not changed');
    expect(html).toContain(`value="${RELEASES_PAGE}"`);
    expect(html).toContain('readOnly');
    expect(html).toMatch(/>Try again<\/button>/);

    const noKey = notice({ phase: 'failed', update, problem: 'no-key', message: '', hidden: false, downloaded: false });
    expect(noKey).not.toMatch(/>Try again<\/button>/);
    expect(noKey).toContain(`value="${RELEASES_PAGE}"`);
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
