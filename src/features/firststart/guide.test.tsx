// The first-start guide seen through the whole app: when it shows and when it
// does not, walking its steps, skipping from each one, and running it again
// from Settings. Rendered by React's real client renderer into the small test
// DOM (src/app/testDom.ts), with a fresh database for each test.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, TestEvent, textOf, type TestElement, type TestWindow } from '../../app/testDom';
import { setDbForTests } from '../../lib/db';
import { resetLockForTests } from '../../lib/lock';
import { setSectionsOffForTests } from '../../lib/sections';
import {
  BACKUP_FOLDER,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  DEFAULT_HOURLY_RATE_CENTS,
  DEFAULT_PARENT_FOLDER,
  FIRST_START,
  INVESTIGATOR_NAME,
  SECTIONS_OFF,
  getSetting,
  setSetting,
} from '../../lib/settings';
import { createCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import { WHATS_NEW_LAST_SEEN } from '../whatsnew/repo';

const { App } = await import('../../app/App');

let dom: ReturnType<typeof installTestDom>;
let win: TestWindow;
let container: TestElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function open(hash = '#/today') {
  win.setHash(hash);
  await act(async () => root.render(<App />));
  await settle();
}

const text = () => textOf(container);
const showing = () => text().includes('Step ') && container.descendants().some((el) => el.getAttribute('class') === 'firststart');
const heading = () => textOf(container.descendants().find((el) => el.localName === 'h1')!);
const stepLine = () => textOf(container.descendants().find((el) => el.getAttribute('class') === 'firststart-step')!);

async function press(label: string) {
  const button = findByText(container, 'button', label);
  if (!button) throw new Error(`No button "${label}" on: ${text().slice(0, 300)}`);
  // The small DOM does not send forms: a submit button's form is sent here, as a browser would.
  const formId = button.getAttribute('type') === 'submit' ? button.getAttribute('form') : null;
  const form = formId ? container.descendants().find((el) => el.getAttribute('id') === formId) : undefined;
  await act(async () => (form ? form.dispatchEvent(new TestEvent('submit', { bubbles: true })) : button.click()));
  await settle();
}

/** The input labelled `label`, found through its label's `for`. */
function input(label: string): TestElement {
  const labelEl = container.descendants().find((el) => el.localName === 'label' && textOf(el) === label);
  const id = labelEl?.getAttribute('for');
  const found = container.descendants().find((el) => el.getAttribute('id') === id);
  if (!found) throw new Error(`No field "${label}"`);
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

beforeEach(async () => {
  dom = installTestDom();
  win = dom.win;
  win.location.search = '';
  // Asked for by React when focus moves into a text box.
  (win as unknown as { getSelection: () => object }).getSelection = () => ({ rangeCount: 0, anchorNode: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});

  resetLockForTests();
  await createTestDb();
  // "What's new" would have nothing to say on any of these.
  await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
  setSectionsOffForTests([]);
  container = win.document.createElement('div');
  win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  setDbForTests(null);
  setSectionsOffForTests([]);
  vi.restoreAllMocks();
});

describe('when the guide shows', () => {
  it('shows on a new install, in place of the app, and remembers it is open', async () => {
    await open();
    expect(showing()).toBe(true);
    expect(heading()).toBe('Welcome to PIToolkit');
    expect(stepLine()).toBe('Step 1 of 6');
    expect(container.descendants().some((el) => el.getAttribute('class') === 'sidebar')).toBe(false);
    expect(await getSetting(FIRST_START)).toBe('open');
  });

  it('stays away from an install with cases, and quietly marks it as not needed', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    await open();
    expect(showing()).toBe(false);
    expect(container.descendants().some((el) => el.getAttribute('class') === 'sidebar')).toBe(true);
    expect(await getSetting(FIRST_START)).toBe('not-needed');
  });

  it('stays away from an install with a business name saved', async () => {
    await setSetting(BUSINESS_NAME, 'Example Investigations');
    await open();
    expect(showing()).toBe(false);
    expect(await getSetting(FIRST_START)).toBe('not-needed');
  });

  it('stays away from an install with contacts but no case', async () => {
    await createContact({ name: 'Dana Example', kind: 'person' });
    await open();
    expect(showing()).toBe(false);
    expect(await getSetting(FIRST_START)).toBe('not-needed');
  });

  it('stays away once marked, even when every record is deleted later', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    await open();
    await act(async () => root.unmount());
    // As after deleting the only case: still not a new install.
    await createTestDb();
    await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
    await setSetting(FIRST_START, 'not-needed');
    root = createRoot(container as unknown as HTMLElement);
    await open();
    expect(showing()).toBe(false);
  });

  it.each(['finished', 'skipped'])('stays away once %s', async (value) => {
    await setSetting(FIRST_START, value);
    await open();
    expect(showing()).toBe(false);
    expect(await getSetting(FIRST_START)).toBe(value);
  });

  it('shows again, from step 1 with the saved answers filled in, after the app was closed part-way', async () => {
    await setSetting(FIRST_START, 'open');
    await setSetting(BUSINESS_NAME, 'Example Investigations');
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    await open();
    expect(heading()).toBe('Welcome to PIToolkit');
    await press('Start');
    expect(valueOf('Business name')).toBe('Example Investigations');
  });

  it('shows in preview when asked for with ?firststart=1, whatever the records hold, and remembers nothing', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    win.location.search = '?firststart=1';
    await open();
    expect(showing()).toBe(true);
    expect(await getSetting(FIRST_START)).toBeNull();
  });
});

describe('walking the guide', () => {
  it('saves each answer through Settings, keeps answers going back and forth, and ends on a summary', async () => {
    await open();
    await press('Start');
    expect(heading()).toBe('Your details');
    expect(stepLine()).toBe('Step 2 of 6');
    // Focus moves to the step's heading.
    expect(win.document.activeElement?.localName).toBe('h1');
    expect(text()).toContain('These go on your invoices and documents.');

    await type('Business name', '  Example Investigations ');
    await type('Email', 'not an email');
    await press('Next');
    // The same rules as Settings: nothing saved, the problem shown under the field.
    expect(heading()).toBe('Your details');
    expect(text()).toContain('Enter an email address like name@example.com, or leave it empty.');
    expect(await getSetting(BUSINESS_NAME)).toBeNull();

    // Typed but not yet saved: kept going back and forward.
    await press('Back');
    expect(heading()).toBe('Welcome to PIToolkit');
    await press('Start');
    expect(valueOf('Business name')).toBe('  Example Investigations ');

    await type('Email', 'dana@example.com');
    await press('Next');
    expect(heading()).toBe('Where things go');
    // Saved as Settings saves them: trimmed, under the same keys.
    expect(await getSetting(BUSINESS_NAME)).toBe('Example Investigations');
    expect(await getSetting(BUSINESS_EMAIL)).toBe('dana@example.com');
    expect(await getSetting(INVESTIGATOR_NAME)).toBe('');

    expect(text()).toContain('Each new case gets its own folder here. A network drive is fine.');
    expect(text()).toContain('Ideally a different drive from this computer, so a backup survives if the computer does not.');
    // Case files offers the standard folder, in the sidebar dialog's words, beside the picker.
    expect(text()).toContain('The standard folder is “PIToolkit Cases” in your Documents folder. It is made when you choose it.');
    expect(findByText(container, 'button', 'Use the standard folder')).toBeDefined();
    const chooseButtons = container.descendants().filter((el) => el.localName === 'button' && textOf(el) === 'Choose folder…');
    expect(chooseButtons).toHaveLength(1);
    await press('Choose another folder…');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\Cases');
    expect(findByText(container, 'button', 'Use the standard folder')).toBeUndefined();
    // The same state the sidebar's status area shows.
    expect(text()).toContain('Case files connected');
    await press('Choose folder…');
    expect(await getSetting(BACKUP_FOLDER)).toBe('Z:\\Cases');

    await press('Next');
    expect(heading()).toBe('What you use');
    expect(text()).toContain('Turn off what you do not use. Nothing is deleted, and you can turn it back on in Settings.');
    const billingName = container.descendants().find((el) => el.getAttribute('class') === 'switch-name' && textOf(el) === 'Billing');
    const billing = container
      .descendants()
      .find((el) => el.getAttribute('aria-labelledby') === billingName?.getAttribute('id')) as TestElement & { checked: boolean };
    await act(async () => {
      billing.checked = false;
      billing.click();
    });
    await settle();
    expect(await getSetting(SECTIONS_OFF)).toBe('billing');

    // Back and forward again: the saved folder is still shown.
    await press('Back');
    expect(text()).toContain('Z:\\Cases');
    await press('Next');
    await press('Next');
    // The password: two equal choices, and "Not now" carries on.
    expect(heading()).toBe('A password for your records');
    expect(stepLine()).toBe('Step 5 of 6');
    expect(findByText(container, 'button', 'Set a password…')?.getAttribute('class')).toBe(
      findByText(container, 'button', 'Not now')?.getAttribute('class'),
    );
    await press('Not now');
    expect(heading()).toBe('You are set up');
    expect(stepLine()).toBe('Step 6 of 6');
    expect(text()).toContain('Example Investigations');
    expect(text()).toContain('7 of 8 on');
    expect(text()).toContain('Change any of this in Settings.');
    expect(findByText(container, 'button', 'Skip set-up')).toBeUndefined();
    expect(await getSetting(FIRST_START)).toBe('finished');

    await press('Start your first case');
    expect(showing()).toBe(false);
    expect(win.location.hash).toBe('#/cases/new');
  });

  it('refuses PIToolkit’s own program folder, as Settings does', async () => {
    win.location.search = '?programfolder=Z:\\Cases';
    await open();
    await press('Start');
    await press('Next');
    await press('Choose another folder…');
    expect(text()).toContain('That folder was not chosen.');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBeNull();
    await press('Choose folder…');
    await settle();
    expect(text()).toContain('The backup folder was not changed.');
    expect(await getSetting(BACKUP_FOLDER)).toBeNull();
  });

  it('offers the standard folder for case files, made and saved when chosen', async () => {
    await open();
    await press('Start');
    await press('Next');
    await press('Use the standard folder');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('C:\\Users\\Preview\\Documents\\PIToolkit Cases');
    expect(text()).toContain('C:\\Users\\Preview\\Documents\\PIToolkit Cases');
    expect(findByText(container, 'button', 'Use the standard folder')).toBeUndefined();
  });

  it('Go to Today ends it', async () => {
    await open();
    for (const label of ['Start', 'Next', 'Next', 'Next', 'Not now']) await press(label);
    expect(text()).toContain('Not set');
    await press('Go to Today');
    expect(showing()).toBe(false);
    expect(win.location.hash).toBe('#/today');
  });
});

describe('skipping', () => {
  it.each([0, 1, 2, 3])('from step %i keeps what was saved, marks it skipped and goes to Today', async (steps) => {
    await setSetting(DEFAULT_PARENT_FOLDER, 'Z:\\Cases');
    await open('#/contacts');
    for (const label of ['Start', 'Next', 'Next'].slice(0, steps)) await press(label);
    if (steps === 3) expect(heading()).toBe('What you use');
    await press('Skip set-up');
    expect(showing()).toBe(false);
    expect(win.location.hash).toBe('#/today');
    expect(await getSetting(FIRST_START)).toBe('skipped');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\Cases');
  });

  it('does not save details typed but not sent with Next', async () => {
    await open();
    await press('Start');
    await type('Business name', 'Example Investigations');
    await press('Skip set-up');
    expect(await getSetting(BUSINESS_NAME)).toBeNull();
  });
});

describe('the default hourly rate on the details step', () => {
  const HINT = 'What you usually charge for an hour. You can leave it empty and set it later in Settings.';

  it('is offered with the details, saved with Next, and still there going back', async () => {
    await open();
    await press('Start');
    expect(text()).toContain(HINT);
    await type('Default hourly rate', '95');
    await press('Next');
    expect(heading()).toBe('Where things go');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('9500');
    await press('Back');
    expect(valueOf('Default hourly rate')).toBe('95.00');
  });

  it('left empty, saves no rate and carries on', async () => {
    await open();
    await press('Start');
    await type('Business name', 'Example Investigations');
    await press('Next');
    expect(heading()).toBe('Where things go');
    expect(await getSetting(BUSINESS_NAME)).toBe('Example Investigations');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
  });

  it('shows the rate already saved, and emptying the box leaves it', async () => {
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '12500');
    await setSetting(FIRST_START, 'open');
    await open();
    await press('Start');
    expect(valueOf('Default hourly rate')).toBe('125.00');
    await type('Default hourly rate', '');
    await press('Next');
    expect(heading()).toBe('Where things go');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('12500');
  });

  it('is left out while Billing is switched off', async () => {
    await setSetting(SECTIONS_OFF, 'billing');
    setSectionsOffForTests(['billing']);
    await open();
    await press('Start');
    expect(heading()).toBe('Your details');
    expect(text()).not.toContain('Default hourly rate');
    await press('Next');
    expect(heading()).toBe('Where things go');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
  });
});

describe('running it again from Settings', () => {
  it('brings it back on an install in use, and it goes away again when skipped', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    await setSetting(BUSINESS_NAME, 'Example Investigations');
    await open('#/settings');
    expect(showing()).toBe(false);
    expect(text()).toContain('Run the set-up guide again');
    await press('Run the set-up guide again');
    expect(showing()).toBe(true);
    expect(heading()).toBe('Welcome to PIToolkit');
    await press('Start');
    expect(valueOf('Business name')).toBe('Example Investigations');
    await press('Skip set-up');
    expect(showing()).toBe(false);
    expect(await getSetting(FIRST_START)).toBe('skipped');
  });
});
