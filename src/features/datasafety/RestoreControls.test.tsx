// A restore waiting for the next start is shown in Settings › Backup, with
// ways to make it happen now or give it up. Rendered by React's real client
// renderer into the small test DOM (src/app/testDom.ts).

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, textOf, type TestElement, type TestWindow } from '../../app/testDom';

const state = vi.hoisted(() => ({ waiting: null as string | null, cancelled: 0, restartFails: false }));

vi.mock('../../lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/files')>()),
  getPendingRestore: () => Promise.resolve(state.waiting),
  cancelRestore: () => {
    state.cancelled += 1;
    state.waiting = null;
    return Promise.resolve();
  },
  restartApp: () => (state.restartFails ? Promise.reject(new Error('The restart was refused.')) : Promise.resolve()),
}));

const { keptAtMs, keptKindLabel, PendingRestore, RestoreControls } = await import('./RestoreControls');

let dom: { win: TestWindow; remove: () => void };
let container: TestElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

beforeEach(() => {
  dom = installTestDom();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  state.cancelled = 0;
  state.restartFails = false;
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  vi.restoreAllMocks();
});

describe('a restore waiting for the next start', () => {
  it('is shown, naming the backup, and can be cancelled', async () => {
    state.waiting = 'Z:\\Backups\\pitoolkit-backup-2026-11-20-090000.db';
    await act(async () => root.render(<PendingRestore />));
    await settle();
    const text = textOf(container);
    expect(text).toContain('A restore is waiting.');
    expect(text).toContain('The next time PIToolkit starts');
    expect(text).toContain('pitoolkit-backup-2026-11-20-090000.db');

    await act(async () => findByText(container, 'button', 'Cancel the restore')!.click());
    await settle();
    expect(state.cancelled).toBe(1);
    expect(textOf(container)).toBe('');
  });

  it('says plainly what to do when the restart does not happen', async () => {
    state.waiting = 'Z:\\Backups\\b.db';
    state.restartFails = true;
    await act(async () => root.render(<PendingRestore />));
    await settle();
    await act(async () => findByText(container, 'button', 'Restart and restore now')!.click());
    await settle();
    expect(textOf(container)).toContain('Close it and open it again to restore now.');
    expect(textOf(container)).toContain('A restore is waiting.');
  });

  it('shows nothing when no restore is waiting', async () => {
    state.waiting = null;
    await act(async () => root.render(<PendingRestore />));
    await settle();
    expect(textOf(container)).toBe('');
  });
});

describe('the Restore part of Settings › Backup', () => {
  it('links to the guide to moving to a new computer, beside the Restore button', () => {
    const html = renderToStaticMarkup(<RestoreControls />);
    const actions = /<div class="actions">(.*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(actions).toContain('Restore from a backup…');
    expect(actions).toContain('href="#/settings/moving-to-a-new-computer"');
    expect(actions).toContain('Moving to a new computer?');
  });
});

describe('kept files', () => {
  const file = (fileName: string, more: object = {}) => ({ fileName, path: `C:\\Data\\${fileName}`, modifiedMs: 0, size: 1, ...more });

  it('are named by what they are, not by their file name', () => {
    expect(keptKindLabel(file('pitoolkit-before-restore-20261127-140507.db'))).toBe('Records before a restore');
    expect(keptKindLabel(file('pitoolkit-before-restore-20261127-140507.db', { kind: 'beforeRestore', encrypted: true }), true)).toBe(
      'Records before a restore (protected)',
    );
    expect(keptKindLabel(file('pitoolkit-before-encryption-20261128-101500.db', { kind: 'beforeProtection' }))).toBe(
      'Unprotected copy from before the password',
    );
    expect(keptKindLabel(file('pitoolkit-locked-20261128-101500.db', { kind: 'setAside', encrypted: true }))).toBe('Locked records, set aside');
    expect(keptKindLabel(file('pitoolkit-locked-20261128-101500.db', { kind: 'setAside' }))).toBe('Records set aside when starting again');
  });

  it('say which are not protected while a password is on', () => {
    const plain = file('pitoolkit-before-restore-20261127-140507.db', { kind: 'beforeRestore', encrypted: false });
    expect(keptKindLabel(plain, true)).toBe('Records before a restore (not protected)');
    expect(keptKindLabel(plain, false)).toBe('Records before a restore');
    expect(keptKindLabel(file('pitoolkit-locked-20261128-101500.db', { kind: 'setAside' }), true)).toBe(
      'Records set aside when starting again (not protected)',
    );
    expect(keptKindLabel(file('pitoolkit-locked-20261128-101500.db', { kind: 'setAside', encrypted: true }), true)).toBe(
      'Locked records, set aside',
    );
  });

  it('say a protected copy is protected, not that it came from a restore, on a PC with no password', () => {
    // The copy kept when the records file went while the password was being turned on.
    const copy = file('pitoolkit-before-restore-20261128-101500.db', { kind: 'beforeRestore', encrypted: true });
    expect(keptKindLabel(copy, false)).toBe('Records protected by a password');
    expect(keptKindLabel(copy)).toBe('Records protected by a password');
  });

  it('have their date read from the name, whatever kept them', () => {
    const when = new Date(2026, 10, 28, 10, 15, 0).getTime();
    expect(keptAtMs('pitoolkit-before-encryption-20261128-101500.db')).toBe(when);
    expect(keptAtMs('pitoolkit-locked-20261128-101500-2.db')).toBe(when);
    expect(keptAtMs('pitoolkit-before-restore-20261128-101500.db')).toBe(when);
    expect(keptAtMs('pitoolkit-locked-20261128-101500.db.key')).toBe(0);
  });
});
