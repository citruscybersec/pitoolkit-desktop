import { describe, expect, it } from 'vitest';

import { cleanWebAddress, encodeForShell, MAX_WEB_ADDRESS, openWebAddress, webAddressFor } from './web';
import shared from './web-addresses.json';

// [typed, what the screens hand the shell, what the shell does with the typed text, why].
// src-tauri/src/web.rs runs the same cases, and checks that the shell takes
// what the screens hand it exactly as it is.
const CASES = shared as [string, string | null, string | null, string][];

describe('webAddressFor', () => {
  it.each(CASES.map(([typed, screen, , why]) => ({ typed, screen, why })))('$why', ({ typed, screen }) => {
    expect(webAddressFor(typed)).toBe(screen);
  });

  it('hands over only what the shell takes as it is', () => {
    for (const [typed, screen] of CASES) {
      if (screen === null) continue;
      // The shell's rule, as in web.rs: printable ASCII, no character that could end the argument, nothing left to encode.
      expect(screen, typed).toMatch(/^https?:\/\/[^/?#@:][\x21-\x7e]*$/i);
      expect(screen, typed).not.toMatch(/["<>\\^`{|},]/);
      expect(encodeForShell(screen)).toBe(screen);
      expect(screen.length).toBeLessThanOrEqual(MAX_WEB_ADDRESS);
    }
  });

  it('refuses an address that is too long once encoded', () => {
    expect(webAddressFor(`https://example.com/${'a'.repeat(1900)}`)).not.toBeNull();
    expect(webAddressFor(`https://example.com/${'é'.repeat(400)}`)).toBeNull();
    expect(webAddressFor(`https://example.com/${','.repeat(700)}`)).toBeNull();
  });
});

describe('cleanWebAddress', () => {
  it('takes off invisible characters anywhere and spaces around', () => {
    expect(cleanWebAddress(' \u200bwww.exa\u200dmple.com\ufeff\u00a0')).toBe('www.example.com');
    expect(cleanWebAddress('https://example.com/a b')).toBe('https://example.com/a b');
  });
});

describe('openWebAddress', () => {
  it('refuses what is not a web address, and in preview opens nothing', async () => {
    await expect(openWebAddress('file:///C:/x')).rejects.toThrow('This is not a web address, so it was not opened.');
    await expect(openWebAddress('www.example.com')).resolves.toBe('preview');
  });
});
