import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { parseChangelog } from '../../../scripts/lib/changelog.mjs';
import { ChangelogEntryView } from './ChangelogView';

const [entry] = parseChangelog(`# T

## 0.3.0 (3 December 2026)

An opening line.

### New
- First <b>thing</b>.
- Second thing.

### After updating
Do this once.
- Then this.
`);

describe('ChangelogEntryView', () => {
  const html = renderToStaticMarkup(<ChangelogEntryView entry={entry} headingLevel={2} />);

  it('shows the version, its date, the opening line, each group and its items', () => {
    expect(html).toContain('Version 0.3.0');
    expect(html).toContain('3 December 2026');
    expect(html).toContain('<p>An opening line.</p>');
    expect(html).toContain('<h3>New</h3>');
    expect(html).toContain('<h3>After updating</h3>');
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain('<p>Do this once.</p>');
  });

  it('shows text as text, never as markup', () => {
    expect(html).not.toContain('<b>');
    expect(html).toContain('First &lt;b&gt;thing&lt;/b&gt;.');
  });

  it('uses one heading level lower inside a dialog', () => {
    const inDialog = renderToStaticMarkup(<ChangelogEntryView entry={entry} headingLevel={3} />);
    expect(inDialog).toContain('<h3 class="whatsnew-version">');
    expect(inDialog).toContain('<h4>New</h4>');
  });
});
