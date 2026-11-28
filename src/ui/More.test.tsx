// The More control: a short line's detail, hidden until asked for. Rendered
// by React's real client renderer into the small test DOM (src/app/testDom.ts).

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installTestDom, textOf, type TestElement, type TestWindow } from '../app/testDom';
import { More } from './More';

let dom: { win: TestWindow; remove: () => void };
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

function toggle(): TestElement {
  const button = container.descendants().find((el) => el.localName === 'button');
  if (!button) throw new Error('no button');
  return button;
}

function detail(): TestElement {
  const id = toggle().getAttribute('aria-controls');
  const found = container.descendants().find((el) => el.getAttribute('id') === id);
  if (!found) throw new Error('aria-controls does not point at the detail');
  return found;
}

async function renderLine(label?: string) {
  await act(async () =>
    root.render(
      <p>
        Backups are made only when you choose Back up now.
        <More label={label}>Old backups are never deleted.</More>
      </p>,
    ),
  );
}

describe('More', () => {
  it('starts closed, with the detail hidden right after the control', async () => {
    await renderLine();
    expect(textOf(toggle())).toBe('More');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(detail().hasAttribute('hidden')).toBe(true);
    // The detail follows the control, so it is reached next by Tab and by a screen reader.
    expect(toggle().nextSibling).toBe(detail());
    expect(textOf(detail())).toBe('Old backups are never deleted.');
  });

  it('opens and closes by click, and aria-expanded follows', async () => {
    await renderLine();
    await act(async () => toggle().click());
    expect(textOf(toggle())).toBe('Less');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(detail().hasAttribute('hidden')).toBe(false);
    await act(async () => toggle().click());
    expect(textOf(toggle())).toBe('More');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(detail().hasAttribute('hidden')).toBe(true);
  });

  it('works by keyboard: it is a real button, which Enter and Space press', async () => {
    await renderLine();
    const button = toggle();
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('tabindex')).toBeNull();
    button.focus();
    expect(dom.win.document.activeElement).toBe(button);
    // A browser turns Enter or Space on a focused button into a click.
    await act(async () => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(dom.win.document.activeElement).toBe(button);
    await act(async () => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('uses the label as its accessible name, with the visible text unchanged', async () => {
    await renderLine('More about backups');
    expect(toggle().getAttribute('aria-label')).toBe('More about backups');
    expect(textOf(toggle())).toBe('More');
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-label')).toBe('Less about backups');
    expect(textOf(toggle())).toBe('Less');
  });

  it('has no aria-label without one, so "More" is its name', async () => {
    await renderLine();
    expect(toggle().getAttribute('aria-label')).toBeNull();
  });

  it('holds block content in a div when asked', async () => {
    await act(async () =>
      root.render(
        <div>
          Some folders are in the wrong place.
          <More block>
            <ol>
              <li>Move them.</li>
            </ol>
          </More>
        </div>,
      ),
    );
    expect(detail().localName).toBe('div');
    expect(textOf(detail())).toBe('Move them.');
  });
});
