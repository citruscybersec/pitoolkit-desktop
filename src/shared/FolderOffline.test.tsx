// The one line a file screen shows when its case folder cannot be reached.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findByText, installTestDom, type TestElement, textOf } from '../app/testDom';
import type { StorageState, StorageWatcher } from '../lib/storage';
import { FolderOffline, saysUnreachable } from './FolderOffline';

function watcher() {
  const calls = { checks: 0 };
  const state: StorageState = { status: 'disconnected', folder: 'Z:\\Cases' };
  const stub: StorageWatcher = {
    getState: () => state,
    subscribe: () => () => undefined,
    check: async () => {
      calls.checks += 1;
      return state;
    },
    refresh: async () => state,
    start: () => () => undefined,
  };
  return { stub, calls };
}

const FOLDER = '\\\\DS220\\Cases\\Okafor';
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('FolderOffline', () => {
  it('says one short line, with Try again, and keeps the longer help under More', () => {
    const html = renderToStaticMarkup(
      <FolderOffline folder={FOLDER} onRetry={() => undefined} watcher={watcher().stub}>
        <p>Files cannot be added until it is back.</p>
      </FolderOffline>,
    );
    expect(text(html)).toMatch(/^This case’s folder is not connected\. More /);
    expect(text(html)).toContain('Try again');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    // The longer help is on the page but hidden until More is chosen.
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>More<\/button>/);
    expect(html).toMatch(/<div[^>]*class="more-detail"[^>]*hidden=""/);
    expect(text(html)).toContain(`PIToolkit cannot reach ${FOLDER}`);
    expect(text(html)).toContain('Your records are safe');
    expect(text(html)).toContain('Files cannot be added until it is back.');
  });

  it('recognises the message for a folder that cannot be reached', () => {
    expect(saysUnreachable('The folder "Z:\\Cases\\X" cannot be reached. If it is on a network drive, check that the drive is connected.')).toBe(true);
    expect(saysUnreachable('Windows would not allow reading "Z:\\Cases\\X".')).toBe(false);
  });
});

describe('Try again', () => {
  let dom: ReturnType<typeof installTestDom>;
  let container: TestElement;
  let root: Root;

  beforeEach(() => {
    dom = installTestDom();
    container = dom.win.document.createElement('div');
    dom.win.document.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    dom.remove();
  });

  it('calls the screen back and asks the case-files watcher to check', async () => {
    const { stub, calls } = watcher();
    let retries = 0;
    await act(async () =>
      root.render(
        <FolderOffline
          onRetry={async () => {
            retries += 1;
          }}
          watcher={stub}
        />,
      ),
    );
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    expect(retries).toBe(1);
    expect(calls.checks).toBe(1);
    // Ready for another go.
    expect(findByText(container, 'button', 'Try again')).toBeDefined();
    expect(textOf(container)).toContain('PIToolkit cannot reach the case folder');
  });

  it('still asks the watcher when the screen’s own retry fails', async () => {
    const { stub, calls } = watcher();
    await act(async () =>
      root.render(
        <FolderOffline
          onRetry={() => Promise.reject(new Error('still offline'))}
          watcher={stub}
        />,
      ),
    );
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    expect(calls.checks).toBe(1);
  });
});
