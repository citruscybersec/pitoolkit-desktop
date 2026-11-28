// The window has one scrolling region, the main content area, and the case
// tabs never scroll. These are layout rules a test DOM cannot measure, so
// the stylesheet is checked for them; the app is also checked in a browser
// (see the report of the change that added this file).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '..', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first rule whose selector list is exactly `selector`, inside `within` if given. */
function rule(selector: string, within: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/,\s*/g, ',\\s*');
  const match = new RegExp(`(?:^|})\\s*${escaped}\\s*{([^}]*)}`, 'm').exec(within);
  if (!match) throw new Error(`No rule for ${selector}`);
  return match[1];
}

const screenMatch = /@media screen\s*{([\s\S]*?)\n}/.exec(css);
const screenBlock = screenMatch?.[1] ?? '';
/** Everything outside that block. */
const outside = screenMatch ? css.replace(screenMatch[0], '') : css;

describe('the app’s layout', () => {
  it('keeps the page itself from scrolling, on screen', () => {
    expect(rule('html, body', screenBlock)).toMatch(/overflow:\s*hidden/);
    expect(rule('html, body, #root', outside)).toMatch(/height:\s*100%/);
    expect(rule('.shell', outside)).toMatch(/height:\s*100%/);
  });

  it('makes the main area the one that scrolls, and the box that holds what is positioned inside it', () => {
    expect(rule('.main', outside)).toMatch(/overflow-y:\s*auto/);
    // Without this, a hidden table caption far down a screen made the page taller than the window.
    expect(rule('.main', screenBlock)).toMatch(/position:\s*relative/);
  });

  it('wraps the tab row instead of scrolling it', () => {
    const tabs = rule('.tabs', outside);
    expect(tabs).toMatch(/flex-wrap:\s*wrap/);
    expect(tabs).not.toMatch(/overflow/);
  });
});
