// ShowMore and useShowMore: a long list shows 100 rows, then 100 more at a
// time, and starts again at 100 for a new search. Rendered by React's real
// client renderer into the small test DOM (src/app/testDom.ts).

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installTestDom, textOf, type TestElement } from '../app/testDom';
import { LIST_PAGE, ShowMore, useShowMore } from './ShowMore';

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

const button = () => container.descendants().find((el) => el.localName === 'button');
const items = () => container.descendants().filter((el) => el.localName === 'li').length;

let setSearch: (value: string) => void = () => {};

function List({ total }: { total: number }) {
  const [search, set] = useState('');
  setSearch = set;
  const { limit, more } = useShowMore(search);
  const rows = Array.from({ length: total }, (_, n) => n);
  return (
    <div>
      <ul>
        {rows.slice(0, limit).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <ShowMore shown={Math.min(limit, total)} total={total} noun="cases" onMore={more} />
    </div>
  );
}

describe('ShowMore', () => {
  it('shows nothing while every row is on screen', async () => {
    await act(async () => root.render(<List total={LIST_PAGE} />));
    expect(items()).toBe(100);
    expect(button()).toBeUndefined();
  });

  it('says how many are shown, and adds a page at a time until all are shown', async () => {
    await act(async () => root.render(<List total={2840} />));
    expect(items()).toBe(100);
    expect(textOf(container)).toContain('Showing 100 of 2,840 cases.');
    expect(textOf(button()!)).toBe('Show 100 more');
    await act(async () => button()!.click());
    expect(items()).toBe(200);
    expect(textOf(container)).toContain('Showing 200 of 2,840 cases.');
  });

  it('offers only what is left, and starts again at a page for a new search', async () => {
    await act(async () => root.render(<List total={130} />));
    expect(textOf(button()!)).toBe('Show 30 more');
    await act(async () => button()!.click());
    expect(items()).toBe(130);
    expect(button()).toBeUndefined();
    await act(async () => setSearch('pemberton'));
    expect(items()).toBe(100);
  });
});
