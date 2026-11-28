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

const { PendingRestore, RestoreControls } = await import('./RestoreControls');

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
