// The start-up screens when a restore stopped part-way, or the records file
// cannot be read: what is offered, and that nothing opens the database (which
// would make a new, empty one) before records are in place. Rendered by
// React's real client renderer into the small test DOM (src/app/testDom.ts).

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, TestElement, textOf, type TestWindow } from '../../app/testDom';
import type { StartupReport } from '../../lib/files';
import { lockState, resetLockForTests } from '../../lib/lock';

const calls = vi.hoisted(() => ({
  getDb: 0,
  report: null as StartupReport | null,
  reportOptions: [] as unknown[],
  finished: null as StartupReport | null,
  putBack: null as StartupReport | null,
  cancelled: 0,
}));

vi.mock('../../lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/db')>()),
  getDb: () => {
    calls.getDb += 1;
    return Promise.reject(new Error('The database must not be opened on this screen.'));
  },
}));

vi.mock('../../lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/files')>()),
  getStartupReport: (options?: unknown) => {
    calls.reportOptions.push(options);
    return Promise.resolve(calls.report!);
  },
  finishRestore: () => Promise.resolve(calls.finished!),
  putBackPreviousRecords: () => Promise.resolve(calls.putBack!),
  cancelRestore: () => {
    calls.cancelled += 1;
    return Promise.resolve();
  },
}));

const { StartupCheck } = await import('./StartupCheck');

const folder = 'C:\\Users\\pi\\AppData\\Roaming\\com.pitoolkit.desktop';
const kept = 'pitoolkit-before-restore-20261127-140507.db';
const base = { restore: null, restorePending: false, unfinished: null, folder };
const unfinished: StartupReport = {
  ...base,
  status: { state: 'fresh' },
  restorePending: true,
  unfinished: { kept, canFinish: true },
  restore: { outcome: 'failed', backup: 'Z:\\Backups\\b.db', message: 'Nothing has been deleted.', folder },
};

let dom: { win: TestWindow; remove: () => void };
let container: TestElement;
let root: Root;
let ready: number;

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

const text = () => textOf(container);
const insideDialog = (el: TestElement) => {
  for (let node = el.parentNode; node; node = node.parentNode) {
    if (node instanceof TestElement && node.localName === 'dialog') return true;
  }
  return false;
};
const buttons = () =>
  container
    .descendants()
    // Buttons in a closed dialog are not on the screen.
    .filter((el) => el.localName === 'button' && !insideDialog(el))
    .map((b) => textOf(b))
    .filter((t) => t !== '');

beforeEach(async () => {
  dom = installTestDom();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  calls.getDb = 0;
  calls.reportOptions = [];
  calls.cancelled = 0;
  ready = 0;
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  vi.restoreAllMocks();
});

async function show(report: StartupReport) {
  calls.report = report;
  await act(async () => root.render(<StartupCheck onReady={() => (ready += 1)} />));
  await settle();
}

describe('a restore that stopped part-way', () => {
  it('offers only ways that end with records in place, and never opens the app onto an empty database', async () => {
    await show(unfinished);
    expect(text()).toContain('The restore did not finish');
    expect(text()).toContain(kept);
    expect(buttons()).toEqual(['Finish the restore', 'Put back my previous records', 'Report a problem…', 'Save a support file…']);
    expect(text()).not.toContain('Cancel the restore');
    expect(ready).toBe(0);
    expect(calls.reportOptions).toEqual([{ recover: true }]);
    expect(calls.getDb).toBe(0);
  });

  it('finishing shows the restore message, then opens the app', async () => {
    calls.finished = {
      ...base,
      status: { state: 'current', version: 10 },
      restore: { outcome: 'applied', backup: 'Z:\\Backups\\b.db', keptAs: kept, folder },
    };
    await show(unfinished);
    await act(async () => findByText(container, 'button', 'Finish the restore')!.click());
    await settle();
    expect(text()).toContain('Your records were restored');
    expect(ready).toBe(0);
    await act(async () => findByText(container, 'button', 'Continue')!.click());
    await settle();
    expect(ready).toBe(1);
    expect(calls.getDb).toBe(0);
  });

  it('putting the previous records back opens the app on them', async () => {
    calls.putBack = { ...base, status: { state: 'current', version: 10 } };
    await show(unfinished);
    await act(async () => findByText(container, 'button', 'Put back my previous records')!.click());
    await settle();
    expect(ready).toBe(1);
    expect(calls.cancelled).toBe(0);
  });

  it('offers only putting back when the restored copy is already gone', async () => {
    await show({ ...base, status: { state: 'fresh' }, unfinished: { kept, canFinish: false } });
    expect(buttons()).toEqual(['Put back my previous records', 'Report a problem…', 'Save a support file…']);
    expect(ready).toBe(0);
  });

  it('the support file is made without opening the database', async () => {
    calls.report = unfinished;
    const { gatherWithoutDatabase } = await import('./GateSupportFile');
    const { buildSupportText } = await import('../support/report');
    const facts = await gatherWithoutDatabase(new Date(2026, 10, 27, 14, 5));
    expect(calls.getDb).toBe(0);
    expect(facts.startup).toEqual({ ok: true, value: unfinished });
    // Asked without `recover`: the support file never changes the records file.
    expect(calls.reportOptions).toEqual([undefined]);
    const textOut = buildSupportText(facts);
    expect(textOut).toContain('PIToolkit support file');
    expect(textOut).toContain('not available');
  });
});

describe('a records file that cannot be read', () => {
  beforeEach(() => resetLockForTests());

  it('offers to try again, a support file and a restore, and checks again on "Try again"', async () => {
    await show({ ...base, status: { state: 'unreadable', message: 'The records file is damaged.' } });
    expect(text()).toContain('PIToolkit cannot read your records');
    expect(buttons()).toEqual(['Try again', 'Report a problem…', 'Save a support file…', 'Restore from a backup…']);
    expect(text()).not.toContain('Open anyway');

    calls.report = { ...base, status: { state: 'current', version: 10 } };
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    await settle();
    expect(calls.reportOptions).toEqual([{ recover: true }, { recover: true }]);
    expect(ready).toBe(1);
    expect(calls.getDb).toBe(0);
  });

  it('offers the recovery key quietly, for protected records whose key file has gone', async () => {
    // The password gate read the state at start-up: no password, as far as anyone knows.
    expect((await lockState()).state).toBe('off');
    await show({ ...base, status: { state: 'unreadable', message: 'The records file cannot be read.' } });
    // Behind one "More", so a PI who never set a password sees only that.
    const more = container.descendants().find((el) => el.localName === 'button' && el.getAttribute('aria-label') === 'More ways to open them');
    expect(more).toBeDefined();
    const link = findByText(container, 'button', 'Use a recovery key');
    const hidden = () => {
      for (let node = link?.parentElement as TestElement | null; node; node = node.parentElement as TestElement | null) {
        if (node.hasAttribute('hidden')) return true;
      }
      return false;
    };
    expect(hidden()).toBe(true);
    await act(async () => more!.click());
    await settle();
    expect(hidden()).toBe(false);
    await act(async () => link!.click());
    await settle();
    expect(text()).toContain('If these records were protected by a password and its key file has gone, your recovery key opens them.');
    expect(text()).not.toContain('Start again with no records');
    await act(async () => findByText(container, 'button', 'Back')!.click());
    await settle();
    expect(text()).toContain('PIToolkit cannot read your records');
    expect(calls.getDb).toBe(0);
  });
});
