// The quiet update check at start: it runs once the records are open and the
// "What's new" note has nothing to show, the sidebar's update row appears
// only when there is a newer version (and its dialog does not open by itself), a failed check shows nothing, and with the setting off
// nothing is asked at all. Rendered by React's real client renderer into the
// small test DOM (see testDom.ts), with the updater replaced.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, textOf, type TestElement } from './testDom';

const updater = vi.hoisted(() => ({ checks: 0, answer: 'newer' as 'newer' | 'none' | 'fail' }));

vi.mock('../lib/updates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/updates')>();
  return {
    ...actual,
    checkForUpdate: async () => {
      updater.checks += 1;
      if (updater.answer === 'fail') throw new actual.UpdateError('offline', 'error sending request');
      return updater.answer === 'newer' ? { version: '9.9.0', currentVersion: __APP_VERSION__, notes: '### New\n- A thing.' } : null;
    },
  };
});

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

let dom: ReturnType<typeof installTestDom>;
let container: TestElement;
let root: Root;

async function start(answer: typeof updater.answer, setting?: string, { newInstall = false } = {}) {
  // A fresh copy of the app (and so of its one update store) for each test.
  vi.resetModules();
  updater.checks = 0;
  updater.answer = answer;
  // Imported after the reset, so the app and the test share one database.
  const { createTestDb } = await import('../test/db');
  const { CHECK_UPDATES_AT_START, FIRST_START, setSetting } = await import('../lib/settings');
  const { WHATS_NEW_LAST_SEEN } = await import('../features/whatsnew/repo');
  await createTestDb();
  // An install in use, unless the test is of a new one: the set-up guide is done.
  if (!newInstall) {
    await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
    await setSetting(FIRST_START, 'finished');
  }
  if (setting !== undefined) await setSetting(CHECK_UPDATES_AT_START, setting);
  const { App } = await import('./App');
  dom.win.setHash('#/settings');
  await act(async () => root.render(<App />));
  await settle();
}

beforeEach(() => {
  dom = installTestDom();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  (await import('../lib/db')).setDbForTests(null);
  vi.restoreAllMocks();
});

describe('the update check at start', () => {
  it('runs once after the records open, and shows the row for a newer version', async () => {
    await start('newer');
    expect(updater.checks).toBe(1);
    const row = container.descendants().find((el) => el.getAttribute('aria-label') === 'Update available');
    expect(row?.localName).toBe('button');
    // The row only: the dialog waits until the PI opens it.
    expect(textOf(container)).not.toContain('PIToolkit 9.9.0 is available');
    expect(textOf(container)).not.toContain('Update now');
  });

  it('shows nothing when this is the newest version', async () => {
    await start('none');
    expect(updater.checks).toBe(1);
    expect(textOf(container)).not.toContain('is available');
    expect(textOf(container)).not.toContain('Update available');
  });

  it('shows nothing, and no error, when the check fails', async () => {
    await start('fail');
    expect(updater.checks).toBe(1);
    const text = textOf(container);
    expect(text).not.toContain('is available');
    expect(text).not.toContain('Update available');
    expect(text).not.toContain('Could not check for updates');
    expect(text).not.toContain('ran into a problem');
  });

  it('asks nothing when the PI turned it off', async () => {
    await start('newer', '0');
    expect(updater.checks).toBe(0);
    expect(textOf(container)).not.toContain('is available');
    expect(textOf(container)).not.toContain('Update available');
  });
});

describe('the update check on a new install', () => {
  it('waits while the set-up guide shows, and runs once it is skipped', async () => {
    await start('newer', undefined, { newInstall: true });
    expect(textOf(container)).toContain('Welcome to PIToolkit');
    expect(updater.checks).toBe(0);
    // No menu around the guide, so there is one thing to do.
    expect(container.descendants().some((el) => el.getAttribute('class') === 'sidebar')).toBe(false);

    await act(async () => findByText(container, 'button', 'Skip set-up')!.click());
    await settle();
    expect(textOf(container)).not.toContain('Welcome to PIToolkit');
    expect(dom.win.location.hash).toBe('#/today');
    expect(updater.checks).toBe(1);
    // "What's new" had nothing to say on a new install: it only remembered this version.
    const { getSetting, FIRST_START } = await import('../lib/settings');
    const { WHATS_NEW_LAST_SEEN } = await import('../features/whatsnew/repo');
    expect(await getSetting(WHATS_NEW_LAST_SEEN)).toBe(__APP_VERSION__);
    expect(await getSetting(FIRST_START)).toBe('skipped');
    expect(textOf(container)).not.toContain("What's new");
  });

  it('does not ask again when the guide is run again from Settings', async () => {
    await start('none');
    expect(updater.checks).toBe(1);
    await act(async () => findByText(container, 'button', 'Run the set-up guide again')!.click());
    await settle();
    expect(textOf(container)).toContain('Welcome to PIToolkit');
    await act(async () => findByText(container, 'button', 'Skip set-up')!.click());
    await settle();
    expect(updater.checks).toBe(1);
  });
});
