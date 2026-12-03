// The password screens seen through the whole app, in preview: the start-up
// order, unlocking and every refusal, the recovery key route, turning
// protection on from Settings and from the set-up guide, the restart, the
// kept copy, Settings' own part, and that no password or part of a recovery
// key ever reaches the log or the console. Rendered by React's real client
// renderer into the small test DOM (src/app/testDom.ts).

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, TestElement, TestEvent, textOf, type TestNode, type TestWindow } from '../../app/testDom';
import { setDbForTests } from '../../lib/db';
import { clearSessionLogForTests, sessionLogLines } from '../../lib/log';
import { PREVIEW_PASSWORD, PREVIEW_RECOVERY_GROUPS, resetLockForTests } from '../../lib/lock';
import { setSectionsOffForTests } from '../../lib/sections';
import { BACKUP_FOLDER, FIRST_START, getSetting, setSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { WHATS_NEW_LAST_SEEN } from '../whatsnew/repo';

// What happens in which order at start-up, and a switch for "not available".
// `unlockedNotice` stands for a note the shell finds once the records are unlocked.
const control = vi.hoisted(() => ({
  order: [] as string[],
  notAvailable: false,
  unlockedNotice: undefined as string | undefined,
  noticed: null as { from: unknown; to: unknown } | null,
  // What the guide had remembered at the moment the protected copy of the records was made.
  guideWhenCopied: [] as (string | null)[],
}));

vi.mock('../../lib/lock', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/lock')>();
  return {
    ...real,
    lockState: async () => {
      control.order.push('lock');
      if (control.notAvailable) return { state: 'not-available' as const };
      return real.lockState();
    },
    finishProtecting: async (lastTwoGroups: string) => {
      // The copy holds the records as they are now: anything saved later is left behind at the restart.
      const settings = await import('../../lib/settings');
      control.guideWhenCopied.push(await settings.getSetting(settings.FIRST_START));
      return real.finishProtecting(lastTwoGroups);
    },
    currentLockStatus: () => {
      const status = real.currentLockStatus();
      if (status?.state !== 'unlocked' || control.unlockedNotice === undefined) return status;
      // The same object for the same status, as React's store expects.
      if (control.noticed?.from !== status) control.noticed = { from: status, to: { ...status, justSwitched: control.unlockedNotice } };
      return control.noticed.to as typeof status;
    },
  };
});

vi.mock('../../lib/files', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/files')>();
  return {
    ...real,
    getStartupReport: (options?: { recover?: boolean }) => {
      // The start-up check runs it with `recover`; the password's screens only read the report.
      control.order.push(options?.recover === true ? 'startup-check' : 'report-read');
      return real.getStartupReport(options);
    },
  };
});

vi.mock('../../lib/db', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/db')>();
  return {
    ...real,
    getDb: () => {
      if (!control.order.includes('records')) control.order.push('records');
      return real.getDb();
    },
  };
});

const { App } = await import('../../app/App');
const { DeleteCopyDialog } = await import('./Notice');
const lock = await import('../../lib/lock');
const files = await import('../../lib/files');

let dom: ReturnType<typeof installTestDom>;
let win: TestWindow;
let container: TestElement;
let root: Root;
const g = globalThis as Record<string, unknown>;
let savedHTMLElement: unknown;
/** Everything written to the console during a test. */
let consoleText: string[];

async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function open(search = '', hash = '#/today') {
  control.order = [];
  control.guideWhenCopied = [];
  win.location.search = search;
  resetLockForTests();
  files.resetPreviewRestoreForTests();
  win.setHash(hash);
  await act(async () => root.render(<App />));
  await settle();
}

/** A dialog that is closed, or an element marked hidden (More's detail): not on the screen. */
const offScreen = (el: TestElement) =>
  el.hasAttribute('hidden') || (el.localName === 'dialog' && (el as unknown as { open?: boolean }).open !== true);
function hidden(el: TestElement): boolean {
  for (let node: TestNode | null = el; node; node = node.parentNode) {
    if (node instanceof TestElement && offScreen(node)) return true;
  }
  return false;
}
const all = () => win.document.body.descendants().filter((el) => !hidden(el));
/** The text on the screen: without closed dialogs or closed More details. */
function visibleText(node: TestNode): string {
  if (node instanceof TestElement) return offScreen(node) ? ' ' : node.childNodes.map(visibleText).join('');
  return node.textContent;
}
const text = () => visibleText(container).replace(/\s+/g, ' ').trim();
const heading = () => {
  const open = all().filter((el) => el.localName === 'dialog');
  const h = open.length > 0 ? open[open.length - 1].descendants().find((el) => el.localName === 'h2') : all().find((el) => el.localName === 'h1');
  return h ? textOf(h) : '';
};
const showsShell = () => all().some((el) => el.getAttribute('class') === 'sidebar');
const showsGate = () => all().some((el) => el.getAttribute('class') === 'lock-gate');

function button(label: string): TestElement {
  const found = all().filter((el) => el.localName === 'button' && textOf(el) === label);
  if (found.length === 0) throw new Error(`No button "${label}" on: ${text().slice(0, 400)}`);
  return found[found.length - 1];
}

async function press(label: string) {
  const el = button(label);
  let form: TestElement | undefined;
  if (el.getAttribute('type') === 'submit') {
    const formId = el.getAttribute('form');
    if (formId) form = all().find((f) => f.getAttribute('id') === formId);
    for (let node = el.parentNode; !form && node; node = node.parentNode) {
      if (node instanceof TestElement && node.localName === 'form') form = node;
    }
  }
  // The small DOM does not send forms: a submit button's form is sent here, as a browser would.
  await act(async () => (form ? form.dispatchEvent(new TestEvent('submit', { bubbles: true })) : el.click()));
  await settle();
}

/** Opens the More whose name for screen readers is `label`. */
async function more(label: string) {
  const el = all().find((b) => b.localName === 'button' && b.getAttribute('aria-label') === label);
  if (!el) throw new Error(`No More "${label}"`);
  await act(async () => el.click());
  await settle();
}

function input(label: string): TestElement {
  const labels = all().filter((el) => el.localName === 'label' && textOf(el) === label);
  const id = labels[labels.length - 1]?.getAttribute('for');
  const found = all().find((el) => el.getAttribute('id') === id);
  if (!found) throw new Error(`No field "${label}" on: ${text().slice(0, 400)}`);
  return found;
}

async function type(label: string, value: string) {
  // React was loaded before this small DOM existed, so it watches text boxes
  // the old way: from focus, for a key press that changed the value.
  const el = input(label) as TestElement & { value: string; type?: string; attachEvent?: unknown; detachEvent?: unknown };
  el.type = el.getAttribute('type') ?? 'text';
  el.attachEvent = () => undefined;
  el.detachEvent = () => undefined;
  await act(async () => {
    el.focus();
    el.dispatchEvent(new TestEvent('focusin', { bubbles: true }));
    el.value = value;
    el.dispatchEvent(new TestEvent('keyup', { bubbles: true }));
    el.dispatchEvent(new TestEvent('focusout', { bubbles: true }));
  });
}

const valueOf = (label: string) => (input(label) as unknown as { value: string }).value;
const groupsShown = () => all().filter((el) => el.localName === 'li' && el.parentNode instanceof TestElement && el.parentNode.getAttribute('class') === 'lock-key-groups').map(textOf);

beforeEach(async () => {
  dom = installTestDom();
  win = dom.win;
  control.order = [];
  control.notAvailable = false;
  control.unlockedNotice = undefined;
  control.noticed = null;
  (win as unknown as { getSelection: () => object }).getSelection = () => ({ rangeCount: 0, anchorNode: null });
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
  consoleText = [];
  for (const level of ['error', 'warn', 'info', 'log', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleText.push(args.map(String).join(' '));
    });
  }
  clearSessionLogForTests();

  await createTestDb();
  await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
  // The set-up guide is done, except where a test asks for it.
  await setSetting(FIRST_START, 'finished');
  setSectionsOffForTests([]);
  container = win.document.createElement('div');
  win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  g.HTMLElement = savedHTMLElement;
  setDbForTests(null);
  setSectionsOffForTests([]);
  vi.restoreAllMocks();
});

/** Nothing secret was logged or written to the console. */
function expectNothingLogged(secrets: readonly string[]) {
  const everything = [...sessionLogLines(), ...consoleText].join('\n');
  expect(everything.length).toBeGreaterThan(0);
  for (const secret of secrets) {
    expect(everything).not.toContain(secret);
    expect(everything.toLowerCase()).not.toContain(secret.toLowerCase());
  }
}

describe('start-up order', () => {
  it('when protection is not available, starts exactly as before and shows none of it', async () => {
    control.notAvailable = true;
    await setSetting(FIRST_START, '');
    await open('', '#/settings');
    expect(control.order.slice(0, 3)).toEqual(['lock', 'startup-check', 'records']);
    expect(showsGate()).toBe(false);
    // The guide has its five steps, without the password.
    expect(text()).toContain('Step 1 of 5');
    await press('Skip set-up');
    win.setHash('#/settings');
    await settle();
    expect(showsShell()).toBe(true);
    expect(text()).not.toContain('Set a password');
    expect(text()).not.toContain('protected by your password');
  });

  it('when off, starts as before, and Settings offers a password after Backup, under Storage', async () => {
    await open('', '#/settings');
    expect(control.order.slice(0, 3)).toEqual(['lock', 'startup-check', 'records']);
    expect(showsGate()).toBe(false);
    const headings = all().filter((el) => el.localName === 'h3' && el.parentNode instanceof TestElement && el.parentNode.getAttribute('class') === 'settings-part').map(textOf);
    expect(headings.slice(0, 5)).toEqual(['Case files', 'Case folders', 'Backup', 'Password', 'Moving to a new computer']);
    expect(headings.indexOf('Password')).toBe(headings.indexOf('Backup') + 1);
    expect(text()).toContain('Protect your records with a password that PIToolkit asks for each time it opens.');
  });

  it('when locked, asks for the password before the start-up check and before anything opens the records', async () => {
    await open('?simulate=locked');
    expect(showsGate()).toBe(true);
    expect(heading()).toBe('Enter your password');
    expect(control.order).toEqual(['lock']);
    expect(text()).toContain(`The password is ${PREVIEW_PASSWORD}`);

    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(showsShell()).toBe(true);
    expect(control.order.indexOf('startup-check')).toBeGreaterThan(control.order.indexOf('lock'));
    expect(control.order.indexOf('records')).toBeGreaterThan(control.order.indexOf('startup-check'));
  });
});

describe('the unlock screen', () => {
  it('says a wrong password plainly, keeps what was typed, and lets the PI try again without limit', async () => {
    await open('?simulate=locked');
    for (let i = 0; i < 6; i += 1) {
      await type('Password', 'not the password');
      await press('Open');
      expect(text()).toContain('That password did not open your records.');
      expect(valueOf('Password')).toBe('not the password');
    }
    expect(showsShell()).toBe(false);
    // Typing again clears the message.
    await type('Password', PREVIEW_PASSWORD);
    expect(text()).not.toContain('That password did not open your records.');
    await press('Open');
    expect(showsShell()).toBe(true);
  });

  it('does nothing with an empty password', async () => {
    await open('?simulate=locked');
    await press('Open');
    expect(heading()).toBe('Enter your password');
    expect(text()).not.toContain('did not open');
  });

  it('opens with the recovery key, refusing what is not one, a key for other records, and a short or mistyped password', async () => {
    await open('?simulate=locked');
    await press('Forgot your password?');
    expect(heading()).toBe('Use your recovery key');

    await type('Recovery key', '1234 5678');
    await type('New password', 'a new password');
    await type('Type the new password again', 'a new password');
    await press('Open with the new password');
    expect(text()).toContain('That is not a recovery key. It has 16 groups of 4 letters and numbers.');

    await type('Recovery key', 'abcd-'.repeat(16));
    await press('Open with the new password');
    expect(text()).toContain('That recovery key is for other records. Check that the sheet is the one for this PC.');

    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(' ').toLowerCase());
    await type('New password', 'short');
    await type('Type the new password again', 'short');
    await press('Open with the new password');
    expect(text()).toContain('Use at least 10 characters.');

    await type('New password', 'a new password');
    await type('Type the new password again', 'a new pasword');
    await press('Open with the new password');
    expect(text()).toContain('The two passwords are not the same.');
    expect(showsShell()).toBe(false);

    await press('Back to the password');
    expect(heading()).toBe('Enter your password');
    await press('Forgot your password?');
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join('-'));
    await type('New password', 'a new password');
    await type('Type the new password again', 'a new password');
    await press('Open with the new password');
    expect(showsShell()).toBe(true);
    expectNothingLogged(['a new password', 'not the password', PREVIEW_RECOVERY_GROUPS.join('')]);
  });

  it('offers a way out when both are lost, which does nothing on Cancel', async () => {
    await open('?simulate=locked');
    await press('Forgot your password?');
    await type('Recovery key', 'abcd-'.repeat(16));
    await type('New password', 'a forgotten password');
    await press('Start again with no records…');
    expect(heading()).toBe('Start again with no records?');
    expect(text()).toContain(
      'Your locked records are not deleted. They are set aside on this PC: if the recovery sheet turns up, restore them from Settings.',
    );
    expect(text()).toContain('PIToolkit restarts with no records and no password.');
    expect(text()).toContain('A backup made before you set the password can be restored afterwards from Settings.');
    // Quiet: neither the main action nor red.
    expect(button('Start again with no records…').getAttribute('class')).toContain('button-ghost');
    expect(button('Set the locked records aside and start again').getAttribute('class')).not.toContain('danger');

    await press('Cancel');
    expect(heading()).toBe('Use your recovery key');
    expect(sessionLogLines().join('\n')).not.toContain('startAgain');
    await press('Back to the password');
    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(showsShell()).toBe(true);
  });

  it('starting again sets the locked records aside, restarts with no password, and says so once the records open', async () => {
    await open('?simulate=locked');
    await press('Forgot your password?');
    await type('Recovery key', 'abcd-'.repeat(16));
    await type('New password', 'a forgotten password');
    await press('Start again with no records…');
    control.order = [];
    await press('Set the locked records aside and start again');

    expect(control.order).toEqual(['lock', 'startup-check', 'records']);
    expect(heading()).toBe('Your locked records were set aside');
    expect(text()).toContain('They are listed in Settings › Storage, under Kept before a restore.');
    await press('Continue');
    expect(showsShell()).toBe(true);
    win.setHash('#/settings');
    await settle();
    // Listed by what it is and when, not by its file name.
    expect(text()).toContain('Locked records, set aside');
    expect(text()).toContain('Set a password…');
    expectNothingLogged(['a forgotten password', 'abcd'.repeat(16), 'ABCD'.repeat(16)]);
  });

  it.each([
    ['locked-no-key-file', 'is missing'],
    ['locked-key-file-damaged', 'is damaged'],
  ])('with the key file %s, goes straight to the recovery key, with no way back to a password that cannot work', async (name, words) => {
    await open(`?simulate=${name}`);
    expect(heading()).toBe('Use your recovery key');
    expect(text()).toContain(`Your password cannot be checked on this PC, because PIToolkit’s key file ${words}.`);
    expect(findByText(container, 'button', 'Back to the password')).toBeUndefined();
    expect(findByText(container, 'button', 'Start again with no records…')).toBeDefined();
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(''));
    await type('New password', 'a new password');
    await type('Type the new password again', 'a new password');
    await press('Open with the new password');
    expect(showsShell()).toBe(true);
  });

  it('with a key file from a newer version, says so and changes nothing', async () => {
    await open('?simulate=locked-newer');
    expect(heading()).toBe('This version of PIToolkit is too old for your password');
    expect(text()).toContain('Nothing has been changed.');
    expect(all().some((el) => el.localName === 'input')).toBe(false);
    expect(text()).not.toContain('Start again');
    expect(control.order).toEqual(['lock']);
    // The recovery key still opens the records here.
    await press('Use your recovery key');
    expect(heading()).toBe('Use your recovery key');
    expect(text()).toContain('Use your recovery key to open your records here instead.');
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(''));
    await type('New password', 'a new password');
    await type('Type the new password again', 'a new password');
    await press('Open with the new password');
    expect(showsShell()).toBe(true);
  });
});

describe('turning protection on and off from Settings', () => {
  it('walks every step, refusing each mistake, restarts, and asks for the new password', async () => {
    await open('', '#/settings');
    await press('Set a password…');
    expect(heading()).toBe('Set a password');
    expect(text()).toContain(
      'If you lose both the password and the recovery key, nobody can open your records, not even the people who make PIToolkit.',
    );

    // Back up first: no folder yet, so it says what to do.
    await press('Back up now');
    expect(text()).toContain('Choose a backup folder first.');

    await type('Password', 'short');
    await type('Type it again', 'short');
    await press('Next');
    expect(text()).toContain('Use at least 10 characters.');
    await type('Password', 'river stone lamp');
    await type('Type it again', 'river stone lump');
    await press('Next');
    expect(text()).toContain('The two passwords are not the same.');
    await type('Type it again', 'river stone lamp');
    await press('Next');

    expect(heading()).toBe('Your recovery key');
    const groups = groupsShown();
    expect(groups).toHaveLength(16);
    // The printed sheet holds the same key.
    const sheet = win.document.body.descendants().find((el) => el.getAttribute('class') === 'lock-print-sheet')!;
    expect(textOf(sheet)).toContain('PIToolkit recovery key');
    expect(textOf(sheet).replace(/\s/g, '')).toContain(groups.join(''));
    await press('Next');

    expect(heading()).toBe('Check the recovery key');
    await type('Last two groups', groups.slice(12, 14).join(' '));
    await press('Protect my records and restart');
    expect(text()).toContain('Those are not the last two groups. Look at the key again.');
    await press('Back');
    expect(heading()).toBe('Your recovery key');
    await press('Next');
    await type('Last two groups', groups.slice(14).join('-').toLowerCase());
    await press('Protect my records and restart');

    // The restart: the password screen, then the confirmation with the kept copy.
    expect(showsGate()).toBe(true);
    expect(heading()).toBe('Enter your password');
    expect(win.document.body.descendants().some((el) => el.getAttribute('class') === 'lock-print-sheet')).toBe(false);
    control.order = [];
    await type('Password', 'river stone lamp');
    await press('Open');
    expect(heading()).toBe('Your records are now protected');
    // Only once the start-up check has passed and the records have opened.
    expect(control.order).toEqual(['lock', 'startup-check', 'records']);
    expect(text()).toContain('PIToolkit kept an unprotected copy of your records from before');
    await press('Keep it for now');
    expect(showsShell()).toBe(true);

    // Settings: protected, the key ID, the kept copy, and Backup's line.
    expect(text()).toContain('Protected');
    expect(text()).toContain('An unprotected copy of your records from before is still on this PC.');
    expect(text()).toContain('Backups made while the password is on are protected by it too. Earlier backups are not.');

    // Change the password: the wrong current one is refused.
    await press('Change password…');
    await type('Current password', 'river stone lump');
    await type('New password', 'a newer password');
    await type('Type the new password again', 'a newer password');
    await press('Change password');
    expect(text()).toContain('That is not your current password.');
    await type('Current password', 'river stone lamp');
    await press('Change password');
    expect(text()).toContain('Your password was changed. Your recovery key stays the same.');

    // Show the key again: asks for the password.
    await press('Show the recovery key again…');
    await type('Password', 'river stone lamp');
    await press('Show the key');
    expect(text()).toContain('That password is not right.');
    await type('Password', 'a newer password');
    await press('Show the key');
    expect(groupsShown()).toEqual(groups);
    await press('Close');

    // Delete the kept copy, after asking.
    await press('Delete it…');
    expect(text()).toContain('Your protected records and the other kept files are not touched.');
    await press('Delete the copy');
    expect(text()).not.toContain('An unprotected copy of your records from before is still on this PC.');

    // Stop protecting: asks for the password, restarts, says so once.
    await press('Stop protecting…');
    await type('Password', 'river stone lamp');
    await press('Stop protecting and restart');
    expect(text()).toContain('That password is not right.');
    await type('Password', 'a newer password');
    await press('Stop protecting and restart');
    expect(heading()).toBe('Your records are no longer protected');
    await press('Continue');
    expect(showsShell()).toBe(true);
    expect(text()).toContain('Set a password…');

    expectNothingLogged(['river stone lamp', 'river stone lump', 'a newer password', groups.join(''), groups.slice(14).join('')]);
    for (const group of groups) {
      // A single group could appear by chance in a time stamp; only a pair could not.
      expect([...sessionLogLines(), ...consoleText].join('\n')).not.toContain(`${group} `);
    }
  });

  it('deletes the kept copy from the confirmation after the restart', async () => {
    await open('', '#/settings');
    await press('Set a password…');
    await type('Password', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Next');
    const groups = groupsShown();
    await press('Next');
    await type('Last two groups', groups.slice(14).join(''));
    await press('Protect my records and restart');
    await type('Password', 'river stone lamp');
    await press('Open');
    // The copy is offered for deleting only now, with the protected records open.
    expect(showsShell()).toBe(false);
    expect(control.order).toContain('records');
    await press('Delete it now');
    await press('Delete the copy');
    expect(text()).toContain('The unprotected copy was deleted.');
    await press('Continue');
    expect(showsShell()).toBe(true);
    expect(text()).not.toContain('An unprotected copy');
  });

  it('cancelling before the last step changes nothing', async () => {
    await open('', '#/settings');
    await press('Set a password…');
    await type('Password', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Next');
    await press('Cancel');
    expect(text()).toContain('Set a password…');
    expect(text()).not.toContain('Protected');
    // Opening it again starts afresh: nothing typed is kept.
    await press('Set a password…');
    expect(valueOf('Password')).toBe('');
  });

  it('when protecting fails, shows the shell’s message on its own and keeps the PI where they were', async () => {
    await open('?simulate=protect-fails', '#/settings');
    await press('Set a password…');
    await type('Password', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Next');
    const groups = groupsShown();
    await press('Next');
    await type('Last two groups', groups.slice(14).join(''));
    await press('Protect my records and restart');
    expect(text()).toContain(
      'Your records could not be protected (simulated: the protected copy did not match the records). Nothing was changed: they are as they were.',
    );
    // No words of the screen's own in front of it.
    expect(text().match(/Nothing was changed/g)).toHaveLength(1);
    expect(heading()).toBe('Check the recovery key');
    expect(showsShell()).toBe(true);
  });
});

describe('the set-up guide', () => {
  it('offers the password as the last step, and setting it there finishes the guide and asks for it', async () => {
    await setSetting(BACKUP_FOLDER, 'Z:\\Cases');
    await setSetting(FIRST_START, '');
    await open();
    for (const label of ['Start', 'Next', 'Next', 'Next']) await press(label);
    expect(heading()).toBe('A password for your records');
    expect(text()).toContain('Step 5 of 6');
    await press('Set a password…');
    // Back up now works here, with the folder chosen in the guide.
    await press('Back up now');
    expect(text()).toContain('Preview mode cannot write a real backup');
    await type('Password', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Next');
    const groups = groupsShown();
    await press('Next');
    await type('Last two groups', groups.slice(14).join(' '));
    await press('Protect my records and restart');

    // Remembered before the protected copy was made, so the copy carries it:
    // remembered afterwards, the guide came back once the password was typed.
    expect(control.guideWhenCopied).toEqual(['finished']);
    expect(await getSetting(FIRST_START)).toBe('finished');
    expect(heading()).toBe('Enter your password');
    await type('Password', 'river stone lamp');
    await press('Open');
    await press('Keep it for now');
    expect(showsShell()).toBe(true);
    expect(text()).not.toContain('Step ');
  });
});

describe('the set-up guide when the records could not be protected', () => {
  it('stays open, so it is still there at the next start', async () => {
    await setSetting(FIRST_START, '');
    await open('?simulate=protect-fails');
    for (const label of ['Start', 'Next', 'Next', 'Next']) await press(label);
    await press('Set a password…');
    await type('Password', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Next');
    const groups = groupsShown();
    await press('Next');
    await type('Last two groups', groups.slice(14).join(''));
    await press('Protect my records and restart');
    await settle();
    expect(text()).toContain('Your records could not be protected');
    expect(await getSetting(FIRST_START)).toBe('open');
  });
});

describe('deleting the unprotected copy too early', () => {
  it('passes on the shell’s refusal as a plain message, and deletes nothing', async () => {
    resetLockForTests();
    const started = await lock.startProtecting('river stone lamp');
    await lock.finishProtecting(started.key!.groups.slice(14).join(''));
    await lock.restartToSwitch();
    // Protected, and not yet open.
    await act(async () => root.render(<DeleteCopyDialog open onClose={() => {}} onDeleted={() => {}} />));
    await settle();
    await press('Delete the copy');
    expect(text()).toContain('The copy can be deleted once your protected records have opened. Try again from Settings.');
    expect(await lock.unprotectedCopy()).toMatchObject({ kept: true });
  });
});

describe('restoring a protected backup', () => {
  async function chooseTheBackup(simulate: string, title = 'This backup is protected') {
    await open(`?simulate=${simulate}`, '#/settings');
    await press('Restore from a backup…');
    expect(heading()).toBe(title);
  }

  it('asks for the password it was made with, refuses a wrong one, and says the records will be protected by it', async () => {
    await chooseTheBackup('restore-protected');
    expect(text()).toContain('Type the password it was made with.');
    await type('The backup’s password', 'not the one at all');
    await press('Check the backup');
    expect(text()).toContain('That password does not open this backup.');
    expect(heading()).toBe('This backup is protected');
    await type('The backup’s password', PREVIEW_PASSWORD);
    await press('Check the backup');
    expect(heading()).toBe('Restore this backup?');
    expect(text()).toContain('23 cases, 41 contacts and 7 invoices');
    expect(text()).toContain('PIToolkit will then be protected by this backup’s password, and ask for it each time it opens.');
    expect(text()).toContain('pitoolkit-before-restore-');
    expectNothingLogged([PREVIEW_PASSWORD, 'not the one at all']);
  });

  it('offers its recovery key instead, with a new password for PIToolkit, and refuses each mistake', async () => {
    await chooseTheBackup('restore-protected');
    await press('Use its recovery key instead');
    expect(text()).toContain('Type the 16 groups from the backup’s recovery sheet.');
    await type('Recovery key', 'ABCD'.repeat(16));
    await type('Choose a password for PIToolkit', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Check the backup');
    expect(text()).toContain('That recovery key does not open this backup.');
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(' '));
    await type('Choose a password for PIToolkit', 'short');
    await type('Type it again', 'short');
    await press('Check the backup');
    expect(text()).toContain('Use at least 10 characters.');
    await type('Choose a password for PIToolkit', 'river stone lamp');
    await type('Type it again', 'river stone lamp');
    await press('Check the backup');
    expect(heading()).toBe('Restore this backup?');
    expect(text()).toContain('PIToolkit will then be protected by the password you chose, and ask for it each time it opens.');
    expectNothingLogged(['river stone lamp', PREVIEW_RECOVERY_GROUPS.join(''), 'ABCD'.repeat(16)]);
  });

  it('goes straight to the recovery key when the key file is not beside the backup', async () => {
    // Without a key file, all that is known is that it cannot be read as it is: never "is protected".
    await chooseTheBackup('restore-protected-no-key-file', 'This file cannot be read as it is');
    expect(text()).toContain('It is not a PIToolkit backup that can be read as it is. If it was made with a password, its recovery key opens it.');
    expect(text()).not.toContain('is protected');
    expect(findByText(container, 'button', 'Use its password instead')).toBeUndefined();
    await press('Cancel');
    expect(heading()).not.toBe('This file cannot be read as it is');
  });

  it('a backup that needs no key of its own is checked as before', async () => {
    await open('', '#/settings');
    await press('Restore from a backup…');
    expect(text()).toContain('Restoring is only available in the installed app.');
  });
});

describe('a change that stopped part-way and was undone', () => {
  it.each([
    ['on-undone', 'Your records were not protected', 'The password could not be set, so your records are as they were, without a password.'],
    ['restore-undone', 'The backup was not restored', 'The restore could not be finished, so your records are as they were.'],
  ])('%s: says so once, then opens as usual', async (name, title, line) => {
    await open(`?simulate=${name}`);
    expect(heading()).toBe(title);
    expect(text()).toContain(line);
    await press('Continue');
    expect(showsShell()).toBe(true);
  });
});

describe('the records file is not where PIToolkit keeps it', () => {
  it('says so in plain words, opens nothing, and offers Try again, a restore and Start again', async () => {
    await open('?simulate=locked-missing');
    expect(heading()).toBe('PIToolkit cannot find your records');
    expect(text()).toContain('Your protected records are not where PIToolkit keeps them, so nothing has been opened.');
    expect(text()).toContain('An antivirus or other security program may have moved the file.');
    expect(button('Try again')).toBeDefined();
    expect(button('Restore from a backup…')).toBeDefined();
    expect(button('Save a support file…')).toBeDefined();
    expect(showsShell()).toBe(false);
    expect(control.order).not.toContain('records');
    await press('Start again with no records…');
    expect(heading()).toBe('Start again with no records?');
    expect(text()).toContain('Your records file is not here, so only its key file is set aside. If the file turns up, your recovery key opens it.');
    expect(text()).not.toContain('Your locked records are not deleted');
  });

  it('Try again restarts and looks again', async () => {
    await open('?simulate=locked-missing');
    const before = lock.restartCount();
    await press('Try again');
    expect(lock.restartCount()).toBe(before + 1);
  });
});

describe('the records file goes, or is a switch’s copy, while PIToolkit is closed or locked', () => {
  it('the right password after the file went leads to the missing screen, never to an empty new install', async () => {
    await open('?simulate=locked-goes-missing');
    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(heading()).toBe('PIToolkit cannot find your records');
    expect(showsShell()).toBe(false);
    expect(control.order).not.toContain('records');
    expect(control.order).not.toContain('startup-check');
  });

  it('says which backups it restores there, and why not the others', async () => {
    await open('?simulate=locked-missing');
    expect(text()).toContain('Or restore a backup made while your password was on.');
    await more('More about which backups');
    expect(text()).toContain('your password would then not open your records if they come back');
  });

  it('says a copy of the records is kept, offers no restore over it, and Start again says the copy is kept', async () => {
    await open('?simulate=locked-missing-copy');
    expect(heading()).toBe('PIToolkit cannot find your records');
    expect(text()).toContain('PIToolkit still has a copy of your records, made while the password was being changed.');
    expect(() => button('Restore from a backup…')).toThrow();
    expect(button('Try again')).toBeDefined();
    await press('Start again with no records…');
    expect(text()).toContain('its key file is set aside, with the copy of your records PIToolkit made while the password was being changed');
    expect(text()).not.toContain('only its key file');
  });

  it.each([
    ['locked-missing', 'PIToolkit started again with no records', 'Your records file was not here, so only its key file was set aside.'],
    ['locked-missing-copy', 'PIToolkit started again with no records', 'That copy is listed in Settings › Storage, under Kept before a restore.'],
  ])('%s: the notice after starting again says what was set aside', async (name, title, line) => {
    await open(`?simulate=${name}`);
    await press('Start again with no records…');
    await press('Set the locked records aside and start again');
    expect(heading()).toBe(title);
    expect(text()).toContain(line);
    expect(text()).not.toContain('Your locked records were set aside');
  });

  it('starting again while a protected backup waits says the PI’s own records were set aside', async () => {
    await open('?simulate=locked-restore-waiting');
    await press('Forgot your password?');
    await press('Start again with no records…');
    await press('Set the locked records aside and start again');
    expect(heading()).toBe('Your records were set aside');
    expect(text()).toContain('They were not protected.');
  });
});

describe('the right password on a damaged records file', () => {
  it('after a restore chosen there did not finish: says so, that it is still waiting, and offers to cancel it', async () => {
    await open('?simulate=locked-damaged-restore-failed');
    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(heading()).toBe('Your records file is damaged');
    expect(text()).toContain('The backup you chose was not restored.');
    // The tried restore may have written the file's log into it: "or changed it" is not said.
    expect(text()).toContain('so it has not opened it.');
    expect(text()).not.toContain('has not opened or changed it');
    expect(text()).toContain('It is still waiting. Try again makes another attempt; or cancel it and choose another backup.');
    expect(text()).not.toContain('Nothing was changed');
    await more('More about what happened');
    expect(text()).toContain('The records file has not been moved');
    await press('Cancel the restore');
    expect(text()).not.toContain('It is still waiting.');
    expect(button('Restore from a backup…')).toBeDefined();
    expect(showsShell()).toBe(false);
  });

  it('says the records file is damaged, never "Nothing was changed" in front of something else, and offers a restore', async () => {
    await open('?simulate=locked-damaged');
    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(heading()).toBe('Your records file is damaged');
    expect(text()).toContain('Your password is right, but PIToolkit cannot read your records file, so it has not opened or changed it.');
    expect(text()).toContain('Restore a backup to carry on. Your password stays as it is.');
    expect(text()).not.toContain('for other records');
    expect(button('Restore from a backup…')).toBeDefined();
    expect(showsShell()).toBe(false);
    expect(control.order).not.toContain('records');
  });

  it('says the same after the right recovery key', async () => {
    await open('?simulate=locked-damaged');
    await press('Forgot your password?');
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(' '));
    await type('New password', 'river stone lamp');
    await type('Type the new password again', 'river stone lamp');
    await press('Open with the new password');
    expect(heading()).toBe('Your records file is damaged');
    expect(text()).not.toContain('That recovery key is for other records');
  });
});

describe('a protected backup waiting to be restored onto records that are not protected', () => {
  it('says whose password is asked, offers to cancel the restore, and names the PI’s own records truthfully', async () => {
    await open('?simulate=locked-restore-waiting');
    expect(heading()).toBe('Enter your password');
    expect(text()).toContain('A protected backup is waiting to be restored. Type the password it was made with.');
    expect(button('Cancel the restore')).toBeDefined();
    await press('Forgot your password?');
    await press('Start again with no records…');
    expect(text()).toContain('Your own records, which are not protected, are not deleted.');
    expect(text()).not.toContain('Your locked records are not deleted');
  });
});

describe('a protected backup opened with its recovery key, waiting to be restored', () => {
  it('asks for the new password chosen with the recovery key, not the backup’s own', async () => {
    await open('?simulate=locked-restore-waiting-new');
    expect(text()).toContain('Type the new password you chose when you opened it with its recovery key.');
    expect(text()).not.toContain('Type the password it was made with.');
  });
});

describe('the recovery key on damaged records whose key file is damaged too', () => {
  it('is not told it is for other records: either may be so, and a support file is offered', async () => {
    await open('?simulate=locked-key-file-damaged-records-damaged');
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(' '));
    await type('New password', 'river stone lamp');
    await type('Type the new password again', 'river stone lamp');
    await press('Open with the new password');
    expect(text()).toContain('That recovery key did not open your records. Either it is for other records, or your records file is damaged.');
    expect(text()).not.toContain('That recovery key is for other records.');
    expect(button('Save a support file…')).toBeDefined();
  });
});

describe('a protected backup that was not restored, on a PC with a password', () => {
  it('says so once, after the password, then opens as usual', async () => {
    control.unlockedNotice = 'restore-undone';
    await open('?simulate=locked');
    expect(heading()).not.toBe('The backup was not restored');
    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(heading()).toBe('The backup was not restored');
    expect(text()).toContain('The restore could not be finished, so your records are as they were. You can restore the backup again from Settings.');
    await press('Continue');
    expect(showsShell()).toBe(true);
  });
});

describe('a turn-off that did not happen', () => {
  it('says so once, after the password, then opens as usual', async () => {
    await open('?simulate=off-undone');
    await type('Password', PREVIEW_PASSWORD);
    await press('Open');
    expect(heading()).toBe('The password was not turned off');
    expect(text()).toContain('The change could not be finished, so your records are still protected by your password.');
    await press('Continue');
    expect(showsShell()).toBe(true);
  });
});

describe('a backup restored in place of missing records that did not go in at the restart', () => {
  it('stays on the missing screen, says the backup was not restored and still waits, and offers Try again and Cancel', async () => {
    await open('?simulate=locked-missing-restore-failed');
    expect(heading()).toBe('PIToolkit cannot find your records');
    expect(showsShell()).toBe(false);
    expect(control.order).not.toContain('records');
    expect(text()).toContain('The backup you chose was not restored.');
    expect(text()).toContain('It is still waiting. Try again makes another attempt; or cancel it and choose another backup.');
    expect(button('Try again')).toBeDefined();
    await more('More about what happened');
    expect(text()).toContain('files that do not belong to the restored records are in the way');
    await press('Cancel the restore');
    expect(text()).not.toContain('It is still waiting.');
    expect(text()).toContain('The restore was cancelled. Your password and its key file are kept as they are.');
    expect(heading()).toBe('PIToolkit cannot find your records');
    expect(showsShell()).toBe(false);
  });

  it('for a protected backup chosen on a PC with no records file, says only that the backup waits', async () => {
    await open('?simulate=locked-missing-restore-waiting');
    expect(heading()).toBe('The backup was not restored');
    expect(text()).not.toContain('Your protected records are not where PIToolkit keeps them');
    expect(text()).toContain('It is still waiting. Try again makes another attempt; or cancel it: PIToolkit then opens without a password, as before you chose it.');
    expect(button('Try again')).toBeDefined();
    const before = lock.restartCount();
    await press('Cancel the restore');
    expect(lock.restartCount()).toBe(before + 1);
  });
});

describe('starting again when the copy could not take its set-aside name', () => {
  it('does not say the copy is listed in Settings, and says where it is', async () => {
    await open('?simulate=started-again-copy-waiting');
    expect(heading()).toBe('PIToolkit started again with no records');
    expect(text()).toContain('is beside it, but could not be given its set-aside name, so it is not listed in Settings.');
    expect(text()).not.toContain('That copy is listed in Settings');
    await more('More about where the copy is');
    expect(text()).toContain('with a name ending in .waiting');
  });
});

describe('the recovery key with a key file from a newer version', () => {
  it('does not call that key file damaged or gone when the key does not open the records', async () => {
    await open('?simulate=locked-newer-records-damaged');
    await press('Use your recovery key');
    await type('Recovery key', PREVIEW_RECOVERY_GROUPS.join(' '));
    await type('New password', 'river stone lamp');
    await type('Type the new password again', 'river stone lamp');
    await press('Open with the new password');
    expect(text()).toContain('That recovery key did not open your records.');
    expect(text()).not.toContain('damaged or gone');
    expect(text()).toContain('made by a newer version of PIToolkit');
  });
});
