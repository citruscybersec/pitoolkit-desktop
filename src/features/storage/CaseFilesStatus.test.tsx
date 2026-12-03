// The sidebar's "Case files" row and its dialog in each state, drawn with
// React's real client renderer in the small test DOM, with the watcher
// replaced by a stand-in held in a state.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import { getDb, setDbForTests } from '../../lib/db';
import { clearSessionLogForTests, sessionLogLines } from '../../lib/log';
import { DEFAULT_PARENT_FOLDER, getSetting, setSetting } from '../../lib/settings';
import { createStorageWatcher, type StorageState, type StorageWatcher } from '../../lib/storage';
import { createTestDb } from '../../test/db';

// The folder picker, as the PI would answer it: a folder, or `null` for Cancel.
const picker = vi.hoisted(() => ({ answer: null as string | null, asked: [] as (string | undefined)[] }));

// The disk, as far as the standard folder needs it: the Documents folder the
// shell reports, the folders that exist, and the folders made.
const disk = vi.hoisted(() => ({
  documents: null as string | null,
  existing: new Set<string>(),
  made: [] as { parent: string; name: string }[],
  makeFails: null as string | null,
}));

vi.mock('../../lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/files')>()),
  pickFolder: (_title: string, startIn?: string) => {
    picker.asked.push(startIn);
    return Promise.resolve(picker.answer);
  },
  folderExists: (path: string) => Promise.resolve(disk.existing.has(path)),
  createCaseFolder: (parent: string, name: string) => {
    if (disk.makeFails !== null) return Promise.reject(new Error(disk.makeFails));
    disk.made.push({ parent, name });
    const path = `${parent}\\${name}`;
    disk.existing.add(path);
    return Promise.resolve(path);
  },
}));

vi.mock('../../lib/folders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/folders')>()),
  getAppFolders: () => Promise.resolve({ program: null, data: [], documents: disk.documents }),
}));

const { CaseFilesStatus, STORAGE_SETTINGS_PATH } = await import('./CaseFilesStatus');

const SHARE = '\\\\DS220\\Cases';
const DOCUMENTS = 'C:\\Users\\Dana\\Documents';
const STANDARD = 'C:\\Users\\Dana\\Documents\\PIToolkit Cases';

function watcherIn(initial: StorageState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const calls = { checks: 0, starts: 0 };
  const watcher: StorageWatcher & { setState(next: StorageState): void } = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check: async () => {
      calls.checks += 1;
      return state;
    },
    refresh: async () => state,
    start: () => {
      calls.starts += 1;
      return () => undefined;
    },
    setState(next) {
      state = next;
      for (const listener of [...listeners]) listener();
    },
  };
  return { watcher, calls };
}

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
  picker.answer = null;
  picker.asked = [];
  disk.documents = DOCUMENTS;
  disk.existing = new Set([DOCUMENTS]);
  disk.made = [];
  disk.makeFails = null;
  clearSessionLogForTests();
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  g.HTMLElement = savedHTMLElement;
});

async function show(state: StorageState) {
  const stub = watcherIn(state);
  await act(async () => root.render(<CaseFilesStatus watcher={stub.watcher} />));
  return stub;
}

const button = () => container.descendants().find((el) => el.localName === 'button')!;
const dot = () => container.descendants().find((el) => (el.getAttribute('class') ?? '').startsWith('sidebar-dot'))!;

describe('the case files row', () => {
  it('says each state in words, with a dot that only supports them', async () => {
    const cases: [StorageState, string, string][] = [
      [{ status: 'unset', folder: null }, 'Case files: choose a folder', 'grey'],
      [{ status: 'idle', folder: null }, 'Case files: checking…', 'grey'],
      [{ status: 'checking', folder: SHARE }, 'Case files: checking…', 'grey'],
      [{ status: 'connected', folder: SHARE }, 'Case files connected', 'green'],
      [{ status: 'disconnected', folder: SHARE }, 'Case files not connected', 'red'],
    ];
    for (const [state, label, tone] of cases) {
      await show(state);
      // The button's text is its accessible name, and it says the state.
      expect(textOf(button())).toBe(label);
      expect(dot().getAttribute('class')).toBe(`sidebar-dot sidebar-dot-${tone}`);
      expect(dot().getAttribute('aria-hidden')).toBe('true');
      // Changes are announced politely, never as an alert.
      expect(button().parentNode && (button().parentNode as TestElement).getAttribute('role')).toBe('status');
    }
  });

  it('starts the watcher when it appears', async () => {
    const { calls } = await show({ status: 'idle', folder: null });
    expect(calls.starts).toBeGreaterThanOrEqual(1);
  });

  it('follows the watcher', async () => {
    const { watcher } = await show({ status: 'checking', folder: SHARE });
    await act(async () => watcher.setState({ status: 'disconnected', folder: SHARE }));
    expect(textOf(button())).toBe('Case files not connected');
    await act(async () => watcher.setState({ status: 'connected', folder: SHARE }));
    expect(textOf(button())).toBe('Case files connected');
  });
});

const dialogButton = (name: string) => findByText(container, 'button', name);
const focused = () => dom.win.document.activeElement;

describe('the case files dialog', () => {
  it('when no folder is chosen, says what the folder is and offers the standard folder first, focused', async () => {
    await show({ status: 'unset', folder: null });
    await act(async () => button().click());
    await settle();
    const text = textOf(container);
    expect(text).toContain('Choose the folder where PIToolkit makes a folder for each new case.');
    expect(text).toContain('A network drive or a synced folder is fine.');
    expect(text).toContain('The standard folder is “PIToolkit Cases” in your Documents folder. It is made when you choose it.');
    expect(text).not.toContain('Try again');
    expect(text).not.toContain('Change folder…');
    // Where exactly, behind More.
    const more = findByText(container, 'button', 'More')!;
    const detail = container.descendants().find((el) => el.getAttribute('id') === more.getAttribute('aria-controls'))!;
    expect(textOf(detail)).toContain(`It will be ${STANDARD}.`);
    const standard = dialogButton('Use the standard folder')!;
    expect(standard.getAttribute('class')).toContain('button-primary');
    expect(focused()).toBe(standard);
    expect(dialogButton('Choose another folder…')!.getAttribute('class')).toContain('button-secondary');
    expect(dialogButton('Choose folder…')).toBeUndefined();
    // Nothing is made just by opening the dialog.
    expect(disk.made).toEqual([]);
  });

  it('when the Documents folder cannot be found, says so and offers Choose folder…, focused', async () => {
    disk.documents = null;
    await show({ status: 'unset', folder: null });
    await act(async () => button().click());
    await settle();
    const text = textOf(container);
    expect(text).toContain('Your Documents folder could not be found, so there is no standard folder to offer. Choose a folder instead.');
    expect(dialogButton('Use the standard folder')).toBeUndefined();
    const choose = dialogButton('Choose folder…')!;
    expect(choose.getAttribute('class')).toContain('button-primary');
  });

  it('when connected, names the folder, offers Change folder… first and a quiet link to the setting, and closes', async () => {
    await show({ status: 'connected', folder: SHARE });
    await act(async () => button().click());
    const text = textOf(container);
    expect(text).toContain(`PIToolkit can reach ${SHARE}, where new case folders are made.`);
    expect(text).not.toContain('Try again');
    const change = dialogButton('Change folder…')!;
    expect(change.getAttribute('class')).toContain('button-primary');
    expect(focused()).toBe(change);
    const settings = findByText(container, 'a', 'Settings, under Storage');
    expect(settings?.getAttribute('href')).toBe('#/settings?section=case-files');
    expect(settings?.getAttribute('class')).toBe('link');
    await act(async () => dialogButton('Close')!.click());
    expect(textOf(container)).toBe('Case files connected');
  });

  it('when it cannot be reached, says so in one line with the rest behind More, and offers Try again first', async () => {
    const { calls } = await show({ status: 'disconnected', folder: SHARE });
    expect(textOf(container)).not.toContain('Try again');
    await act(async () => button().click());
    expect(textOf(container)).toContain(`PIToolkit cannot reach ${SHARE}. Your records still work.`);
    // The rest waits behind More.
    const more = findByText(container, 'button', 'More')!;
    const detail = container.descendants().find((el) => el.getAttribute('id') === more.getAttribute('aria-controls'))!;
    expect(textOf(detail)).toContain('check that the drive is on and this computer is on the network');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(detail.getAttribute('hidden')).not.toBeNull();
    await act(async () => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const retry = dialogButton('Try again')!;
    expect(retry.getAttribute('class')).toContain('button-primary');
    expect(focused()).toBe(retry);
    expect(dialogButton('Change folder…')!.getAttribute('class')).toContain('button-secondary');
    const settings = findByText(container, 'a', 'Settings, under Storage');
    expect(settings?.getAttribute('href')).toBe('#/settings?section=case-files');
    await act(async () => retry.click());
    expect(calls.checks).toBe(1);
  });

  it('while checking, shows Try again busy and keeps Change folder… usable', async () => {
    await show({ status: 'checking', folder: SHARE });
    await act(async () => button().click());
    expect(textOf(container)).toContain(`PIToolkit is checking whether it can reach ${SHARE}`);
    const busy = dialogButton('Checking…')!;
    expect(busy.getAttribute('disabled')).not.toBeNull();
    const change = dialogButton('Change folder…')!;
    expect(change.getAttribute('disabled')).toBeNull();
    expect(focused()).toBe(change);
  });

  it('the link to Settings lands on Storage › Case files', () => {
    expect(STORAGE_SETTINGS_PATH).toBe('/settings?section=case-files');
  });
});

/** The app's real watcher, reading the setting from a test database, with folders that can be reached as given. */
async function realWatcher(reachable: (folder: string) => boolean) {
  const watcher = createStorageWatcher({
    readFolder: () => getSetting(DEFAULT_PARENT_FOLDER),
    folderExists: (folder) => Promise.resolve(reachable(folder)),
  });
  await act(async () => root.render(<CaseFilesStatus watcher={watcher} />));
  await settle();
  return watcher;
}

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}

describe('choosing the folder from the dialog', () => {
  let stopWatcher: (() => void) | null = null;
  beforeEach(async () => {
    await createTestDb();
  });
  afterEach(() => {
    stopWatcher?.();
    stopWatcher = null;
    setDbForTests(null);
  });

  it('saves the folder chosen, shows it, and the row turns to connected without a restart', async () => {
    const watcher = await realWatcher(() => true);
    stopWatcher = watcher.start();
    expect(textOf(button())).toBe('Case files: choose a folder');
    await act(async () => button().click());

    picker.answer = SHARE;
    const seen: string[] = [];
    const unsubscribe = watcher.subscribe(() => seen.push(watcher.getState().status));
    await act(async () => dialogButton('Choose another folder…')!.click());
    await settle();
    unsubscribe();

    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe(SHARE);
    // It went through "checking…" to connected.
    expect(seen).toContain('checking');
    expect(seen.at(-1)).toBe('connected');
    expect(textOf(button())).toBe('Case files connected');
    // The dialog stays open and now shows the folder, with Change folder….
    expect(textOf(container)).toContain(`PIToolkit can reach ${SHARE}`);
    expect(dialogButton('Change folder…')).toBeDefined();
  });

  it('changes a folder already chosen, with the picker starting there', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, 'Z:\\Cases');
    const watcher = await realWatcher((folder) => folder === SHARE);
    stopWatcher = watcher.start();
    await settle();
    expect(textOf(button())).toBe('Case files not connected');
    await act(async () => button().click());

    picker.answer = SHARE;
    await act(async () => dialogButton('Change folder…')!.click());
    await settle();
    expect(picker.asked).toEqual(['Z:\\Cases']);
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe(SHARE);
    expect(textOf(button())).toBe('Case files connected');
  });

  it('checks again when the same folder is chosen, since nothing changes', async () => {
    let reachable = false;
    await setSetting(DEFAULT_PARENT_FOLDER, SHARE);
    const watcher = await realWatcher(() => reachable);
    stopWatcher = watcher.start();
    await settle();
    expect(textOf(button())).toBe('Case files not connected');
    await act(async () => button().click());
    reachable = true;
    picker.answer = SHARE;
    await act(async () => dialogButton('Change folder…')!.click());
    await settle();
    expect(textOf(button())).toBe('Case files connected');
  });

  it('changes nothing when the picker is cancelled', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, SHARE);
    const watcher = await realWatcher(() => true);
    stopWatcher = watcher.start();
    await settle();
    await act(async () => button().click());
    picker.answer = null;
    await act(async () => dialogButton('Change folder…')!.click());
    await settle();
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe(SHARE);
    expect(textOf(container)).toContain(`PIToolkit can reach ${SHARE}`);
    expect(container.descendants().some((el) => (el.getAttribute('class') ?? '').includes('callout'))).toBe(false);
  });

  it('says plainly when the folder could not be saved, and keeps the one before', async () => {
    const real = getDb();
    const db = await real;
    setDbForTests({
      select: (sql, params) => db.select(sql, params),
      execute: (sql, params) =>
        sql.includes('INSERT INTO settings') ? Promise.reject(new Error('database is locked')) : db.execute(sql, params),
    });
    const watcher = await realWatcher(() => true);
    stopWatcher = watcher.start();
    await act(async () => button().click());
    picker.answer = SHARE;
    await act(async () => dialogButton('Choose another folder…')!.click());
    await settle();
    const text = textOf(container);
    expect(text).toContain('The settings could not be saved');
    expect(text).toContain('Nothing was changed.');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBeNull();
    expect(textOf(button())).toBe('Case files: choose a folder');
    // The button is usable again, to try once more.
    expect(dialogButton('Choose another folder…')!.getAttribute('disabled')).toBeNull();
  });

  it('logs the choice with only its drive or share, never the folder', async () => {
    const watcher = await realWatcher(() => true);
    stopWatcher = watcher.start();
    await act(async () => button().click());
    picker.answer = '\\\\DS220\\Cases\\Whitfield matters';
    await act(async () => dialogButton('Choose another folder…')!.click());
    await settle();
    const lines = sessionLogLines().join('\n');
    expect(lines).toContain('Case files location chosen from the sidebar');
    expect(lines).toContain('\\\\DS220\\Cases');
    expect(lines).not.toContain('Whitfield');
  });
});

describe('the standard folder', () => {
  let stopWatcher: (() => void) | null = null;
  beforeEach(async () => {
    await createTestDb();
  });
  afterEach(() => {
    stopWatcher?.();
    stopWatcher = null;
    setDbForTests(null);
  });

  async function openUnset() {
    const watcher = await realWatcher((folder) => disk.existing.has(folder));
    stopWatcher = watcher.start();
    await settle();
    expect(textOf(button())).toBe('Case files: choose a folder');
    await act(async () => button().click());
    await settle();
    return watcher;
  }

  it('is made when chosen, saved as any other choice, and the row turns to connected', async () => {
    await openUnset();
    await act(async () => dialogButton('Use the standard folder')!.click());
    await settle();
    expect(disk.made).toEqual([{ parent: DOCUMENTS, name: 'PIToolkit Cases' }]);
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe(STANDARD);
    expect(textOf(button())).toBe('Case files connected');
    expect(textOf(container)).toContain(`PIToolkit can reach ${STANDARD}, where new case folders are made.`);
    // The picker was never opened.
    expect(picker.asked).toEqual([]);
  });

  it('is used as it is when it is already there', async () => {
    disk.existing.add(STANDARD);
    await openUnset();
    await act(async () => dialogButton('Use the standard folder')!.click());
    await settle();
    expect(disk.made).toEqual([]);
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe(STANDARD);
    expect(textOf(button())).toBe('Case files connected');
  });

  it('says plainly when it cannot be made, saves nothing, and leaves the choice to the PI', async () => {
    disk.makeFails = 'Access is denied.';
    await openUnset();
    await act(async () => dialogButton('Use the standard folder')!.click());
    await settle();
    expect(textOf(container)).toContain(
      'The folder "PIToolkit Cases" could not be made in your Documents folder. Access is denied. Choose another folder instead.',
    );
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBeNull();
    expect(textOf(button())).toBe('Case files: choose a folder');
    expect(dialogButton('Choose another folder…')!.getAttribute('disabled')).toBeNull();
    expect(dialogButton('Use the standard folder')!.getAttribute('disabled')).toBeNull();
  });

  it('says so when something that is not a folder has its name', async () => {
    disk.makeFails = 'A folder named "PIToolkit Cases" already exists there. Link the existing folder, or change the case title.';
    await openUnset();
    await act(async () => dialogButton('Use the standard folder')!.click());
    await settle();
    const text = textOf(container);
    expect(text).toContain('Something named "PIToolkit Cases" is already there and is not a folder.');
    expect(text).not.toContain('case title');
  });

  it('logs only the drive, never the folder', async () => {
    await openUnset();
    await act(async () => dialogButton('Use the standard folder')!.click());
    await settle();
    const lines = sessionLogLines().join('\n');
    expect(lines).toContain('Case files location chosen from the sidebar');
    expect(lines).toContain('C:');
    expect(lines).not.toContain('Dana');
    expect(lines).not.toContain('Documents');
    expect(lines).not.toContain('PIToolkit Cases');
  });
});
