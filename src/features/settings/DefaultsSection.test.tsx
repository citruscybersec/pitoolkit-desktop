// Settings › Defaults, drawn with React's real client renderer in the small
// test DOM: `?section=defaults` lands on the folder row, and a folder chosen
// elsewhere (the sidebar's Case files dialog) is shown here.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import { setDbForTests } from '../../lib/db';
import { DEFAULT_PARENT_FOLDER, setSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { DefaultsSection } from './DefaultsSection';
import { saveCaseFolderLocation } from './repo';

let dom: ReturnType<typeof installTestDom>;
let container: TestElement;
let root: Root;
let scrolled: TestElement[];

beforeEach(async () => {
  dom = installTestDom();
  scrolled = [];
  (TestElement.prototype as unknown as Record<string, unknown>).scrollIntoView = function (this: TestElement) {
    scrolled.push(this);
  };
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await createTestDb();
});

afterEach(async () => {
  await act(async () => root.unmount());
  delete (TestElement.prototype as unknown as Record<string, unknown>).scrollIntoView;
  dom.remove();
  setDbForTests(null);
});

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}

async function open(hash: string) {
  dom.win.setHash(hash);
  await act(async () => root.render(<DefaultsSection />));
  await settle();
}

const folderRow = () => container.descendants().find((el) => el.getAttribute('class') === 'settings-folder')!;

describe('Settings › Defaults, asked for by its address', () => {
  it('brings the folder row into view and puts the keyboard on its button', async () => {
    await open('#/settings?section=defaults');
    expect(scrolled).toEqual([folderRow()]);
    expect(dom.win.document.activeElement).toBe(findByText(container, 'button', 'Choose folder…'));
  });

  it('does the same when the folder is already chosen', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, 'Z:\\Cases');
    await open('#/settings?section=defaults');
    expect(dom.win.document.activeElement).toBe(findByText(container, 'button', 'Change folder…'));
  });

  it('when Settings is already open, follows the address changing to it', async () => {
    await open('#/settings');
    expect(scrolled).toEqual([]);
    await act(async () => dom.win.setHash('#/settings?section=defaults'));
    await settle();
    expect(scrolled).toEqual([folderRow()]);
    expect(dom.win.document.activeElement).toBe(findByText(container, 'button', 'Choose folder…'));
  });

  it('leaves the screen alone without it, or for another section', async () => {
    await open('#/settings?section=business');
    expect(scrolled).toEqual([]);
    expect(dom.win.document.activeElement).not.toBe(findByText(container, 'button', 'Choose folder…'));
  });
});

describe('Settings › Defaults, when the folder is chosen elsewhere', () => {
  it('shows the new folder', async () => {
    await open('#/settings');
    expect(textOf(folderRow())).toContain('Not set');
    await act(async () => saveCaseFolderLocation('Z:\\Cases'));
    await settle();
    expect(textOf(folderRow())).toContain('Z:\\Cases');
  });

  it('keeps a folder changed here and not yet saved', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, 'Y:\\Old cases');
    await open('#/settings');
    await act(async () => findByText(container, 'button', 'Clear')!.click());
    await act(async () => saveCaseFolderLocation('Z:\\Cases'));
    await settle();
    expect(textOf(folderRow())).toContain('Not set');
  });
});
