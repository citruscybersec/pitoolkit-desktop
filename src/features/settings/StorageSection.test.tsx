// Settings › Storage › Case files, drawn with React's real client renderer in
// the small test DOM: `?section=case-files` lands on it, a folder chosen
// elsewhere (the sidebar's Case files dialog) is shown, and while none is
// chosen the standard folder is offered in the dialog's words.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import { setDbForTests } from '../../lib/db';
import { DEFAULT_PARENT_FOLDER, getSetting, setSetting } from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { saveCaseFolderLocation } from './repo';
import { StorageSection } from './StorageSection';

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

async function settle(rounds = 5) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}

async function open(hash: string) {
  dom.win.setHash(hash);
  await act(async () => root.render(<StorageSection />));
  await settle();
}

const folderRow = () => container.descendants().find((el) => el.getAttribute('class') === 'settings-folder')!;
const heading = () => container.descendants().find((el) => el.getAttribute('id') === 'settings-case-files-heading')!;

describe('Settings › Storage › Case files', () => {
  it('is where the sidebar’s Case files dialog sends the PI: brought into view with the keyboard on its heading', async () => {
    await open('#/settings?section=case-files');
    expect(scrolled).toContain(heading());
    expect(dom.win.document.activeElement).toBe(heading());
  });

  it('shows a folder chosen elsewhere while Settings is open', async () => {
    await open('#/settings');
    expect(textOf(folderRow())).toContain('Not set');
    await act(async () => saveCaseFolderLocation('Z:\\Cases'));
    await settle();
    expect(textOf(folderRow())).toContain('Z:\\Cases');
  });

  it('while no folder is chosen, offers the standard folder in the dialog’s words, and saves it when chosen', async () => {
    await open('#/settings');
    expect(textOf(folderRow())).toContain('The standard folder is “PIToolkit Cases” in your Documents folder. It is made when you choose it.');
    expect(findByText(folderRow(), 'button', 'Choose another folder…')).toBeDefined();
    await act(async () => findByText(folderRow(), 'button', 'Use the standard folder')!.click());
    await settle();
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('C:\\Users\\Preview\\Documents\\PIToolkit Cases');
    expect(textOf(folderRow())).toContain('C:\\Users\\Preview\\Documents\\PIToolkit Cases');
    expect(findByText(folderRow(), 'button', 'Use the standard folder')).toBeUndefined();
    expect(findByText(folderRow(), 'button', 'Change folder…')).toBeDefined();
  });

  it('does not offer it once a folder is chosen', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, 'Z:\\Cases');
    await open('#/settings');
    expect(textOf(folderRow())).not.toContain('standard folder');
    expect(findByText(folderRow(), 'button', 'Use the standard folder')).toBeUndefined();
  });
});
