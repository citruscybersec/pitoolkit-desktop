// A screen or case section that crashes shows the error screen in its own
// place; the sidebar and the other screens and tabs keep working, moving away
// clears the error, and "Try again" draws the failed part again. Rendered by
// React's real client renderer into the small test DOM (see testDom.ts).

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setDbForTests } from '../lib/db';
import { clearSessionLogForTests, sessionLogLines } from '../lib/log';
import { setSetting } from '../lib/settings';
import { createTestDb } from '../test/db';
import { WHATS_NEW_LAST_SEEN } from '../features/whatsnew/repo';
import type { CaseTab } from '../shared/feature';
import { findByText, installTestDom, textOf, type TestElement, type TestWindow } from './testDom';

const broken = vi.hoisted(() => ({ route: true, tab: true }));

function Boom() {
  if (broken.route) throw new TypeError('Cannot read properties of undefined (reading "Quartermaine")');
  return <p>The boom screen works now.</p>;
}

vi.mock('./registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./registry')>();
  return {
    ...actual,
    getRoutes: () => [{ path: '/boom', featureId: 'test', render: () => <Boom /> }, ...actual.getRoutes()],
  };
});

// Two test tabs, added to a real feature so they reach the case screen through
// the real registry, as any feature's tabs do.
const testTabs: CaseTab[] = [
  {
    id: 'boom',
    label: 'Boom',
    order: 1,
    // The render function itself throws, before any component is drawn.
    render: () => {
      if (broken.tab) throw new TypeError('x is not a function');
      return <p>The boom tab works now.</p>;
    },
  },
  { id: 'calm', label: 'Calm', order: 2, render: () => <p>The calm tab works.</p> },
];
vi.mock('../features/updates/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/updates/index')>();
  return { ...actual, feature: { ...actual.feature, caseTabs: [...(actual.feature.caseTabs ?? []), ...testTabs] } };
});

const { App } = await import('./App');

let dom: ReturnType<typeof installTestDom>;
let win: TestWindow;
let container: TestElement;
let root: Root;

/** Lets the app's promises (start-up check, opening the database, loading) settle. */
async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function go(hash: string) {
  await act(async () => {
    win.setHash(hash);
  });
  await settle();
}

const text = () => textOf(container);

beforeEach(async () => {
  dom = installTestDom();
  win = dom.win;
  clearSessionLogForTests();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const db = await createTestDb();
  await db.execute("INSERT INTO cases (title, folder_path) VALUES ('Zebulon Quartermaine', 'Z:\\Cases')");
  // "What's new" has been seen, so its window does not open over the test.
  await setSetting(WHATS_NEW_LAST_SEEN, __APP_VERSION__);
  broken.route = true;
  broken.tab = true;
  container = win.document.createElement('div');
  win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  setDbForTests(null);
  vi.restoreAllMocks();
});

describe('a screen that crashes', () => {
  it('shows the error screen in its place and leaves the sidebar working', async () => {
    win.setHash('#/boom');
    await act(async () => root.render(<App />));
    await settle();

    expect(text()).toContain('This screen ran into a problem and could not be shown.');
    expect(text()).toContain('Nothing you saved has been lost');
    // No technical detail on the screen.
    expect(text()).not.toContain('Cannot read properties');
    expect(findByText(container, 'button', 'Try again')).toBeDefined();
    expect(findByText(container, 'button', 'Reload the app')).toBeDefined();
    expect(findByText(container, 'button', 'Save a support file…')).toBeDefined();

    // The sidebar is still there, and its links lead to working screens.
    const settingsLink = findByText(container, 'a', 'Settings');
    expect(settingsLink?.getAttribute('href')).toBe('#/settings');
    await go('#/whats-new');
    expect(text()).not.toContain('ran into a problem');
    expect(text()).toContain('You have version');

    // The crash was logged, without the record text in the message.
    const logged = sessionLogLines().find((line) => line.includes('This screen failed to display'));
    expect(logged).toContain('route=#/boom');
    expect(logged).toContain('TypeError');
    expect(logged).not.toContain('Quartermaine');
  });

  it('draws the screen again on "Try again"', async () => {
    win.setHash('#/boom');
    await act(async () => root.render(<App />));
    await settle();
    expect(text()).toContain('ran into a problem');

    // Still broken: trying again shows the error again.
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    expect(text()).toContain('ran into a problem');

    broken.route = false;
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    expect(text()).toContain('The boom screen works now.');
    expect(text()).not.toContain('ran into a problem');
  });
});

describe('a case tab that crashes', () => {
  it('shows the error in the tab and leaves the other tabs working', async () => {
    win.setHash('#/cases/1/boom');
    await act(async () => root.render(<App />));
    await settle();

    expect(text()).toContain('Zebulon Quartermaine');
    expect(text()).toContain('The Boom section ran into a problem and could not be shown.');
    for (const label of ['Overview', 'Boom', 'Calm']) expect(findByText(container, 'a', label)).toBeDefined();
    expect(findByText(container, 'a', 'Settings')).toBeDefined();

    await go('#/cases/1/calm');
    expect(text()).toContain('The calm tab works.');
    expect(text()).not.toContain('ran into a problem');

    // Back to the broken tab, which is fixed now: it is drawn afresh.
    broken.tab = false;
    await go('#/cases/1/boom');
    expect(text()).toContain('The boom tab works now.');
  });

  it('draws the tab again on "Try again"', async () => {
    win.setHash('#/cases/1/boom');
    await act(async () => root.render(<App />));
    await settle();
    expect(text()).toContain('The Boom section ran into a problem');
    broken.tab = false;
    await act(async () => findByText(container, 'button', 'Try again')!.click());
    expect(text()).toContain('The boom tab works now.');
  });
});

describe('the error boundary on its own', () => {
  it('starts afresh when the route changes, even without a key', async () => {
    const { ErrorBoundary } = await import('./ErrorBoundary');
    win.setHash('#/boom');
    await act(async () =>
      root.render(
        <ErrorBoundary what="This part">
          <Boom />
        </ErrorBoundary>,
      ),
    );
    expect(text()).toContain('This part ran into a problem');
    broken.route = false;
    await go('#/elsewhere');
    expect(text()).toContain('The boom screen works now.');
  });
});
