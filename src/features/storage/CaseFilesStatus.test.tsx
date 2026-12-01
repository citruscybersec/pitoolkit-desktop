// The sidebar's "Case files" row and its dialog in each state, drawn with
// React's real client renderer in the small test DOM, with the watcher
// replaced by a stand-in held in a state.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import type { StorageState, StorageWatcher } from '../../lib/storage';
import { CaseFilesStatus } from './CaseFilesStatus';

const SHARE = '\\\\DS220\\Cases';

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
      [{ status: 'unset', folder: null }, 'Case files: not set', 'grey'],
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

describe('the case files dialog', () => {
  it('names the folder, says records still work, and offers Try again when not connected', async () => {
    const { calls } = await show({ status: 'disconnected', folder: SHARE });
    expect(textOf(container)).not.toContain('Try again');
    await act(async () => button().click());
    const text = textOf(container);
    expect(text).toContain(`PIToolkit cannot reach ${SHARE}`);
    expect(text).toContain('Your records still work');
    expect(text).toContain('check that the drive is on and this computer is on the network');
    const settings = findByText(container, 'a', 'Change in Settings');
    expect(settings?.getAttribute('href')).toBe('#/settings?section=case-files');
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    expect(calls.checks).toBe(1);
  });

  it('says where the folder is set when none is chosen', async () => {
    await show({ status: 'unset', folder: null });
    await act(async () => button().click());
    const text = textOf(container);
    expect(text).toContain('No folder is chosen yet for new case folders');
    expect(text).toContain('the first time you create a case, or in Settings');
    expect(text).not.toContain('Try again');
    expect(findByText(container, 'a', 'Choose in Settings')).toBeDefined();
  });

  it('says it can reach the folder when connected, and closes', async () => {
    await show({ status: 'connected', folder: SHARE });
    await act(async () => button().click());
    expect(textOf(container)).toContain(`PIToolkit can reach ${SHARE}`);
    expect(textOf(container)).not.toContain('Try again');
    await act(async () => findByText(container, 'button', 'Close')!.click());
    expect(textOf(container)).toBe('Case files connected');
  });
});
