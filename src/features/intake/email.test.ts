import { describe, expect, it } from 'vitest';

import { htmlToText, MAX_HTML_CHARS, safeFileName, uniqueSafeNames } from './email';

/** Runs `work` and fails if it takes longer than `limitMs`. */
function quickly<T>(work: () => T, limitMs = 300): T {
  const started = performance.now();
  const result = work();
  expect(performance.now() - started).toBeLessThan(limitMs);
  return result;
}

describe('htmlToText', () => {
  it('keeps the text, ends lines at breaks and block ends, and drops tags', () => {
    const html =
      '<html><head><title>Not shown</title><style>p { color: red }</style></head><body>' +
      '<p>Dear Ms. Whitfield,</p><div>Please serve <b>today</b>.<br>Thanks<BR/>Dana</div>' +
      '<script type="text/javascript">alert(1)</script><h2>Notes</h2><ul><li>One</li><li>Two</li></ul></body></html>';
    expect(htmlToText(html)).toBe('Dear Ms. Whitfield,\nPlease serve today .\nThanks\nDana\nNotes\nOne\nTwo');
  });

  it('decodes the common entities after the tags are gone, so escaped tags stay as text', () => {
    expect(htmlToText('Smith &amp; Jones&nbsp;LLP &lt;b&gt; &quot;x&quot; &#39;y&#39;')).toBe(`Smith & Jones LLP <b> "x" 'y'`);
  });

  it('matches skipped elements and closing tags in any case, and only by their whole name', () => {
    expect(htmlToText('<STYLE>a{}</Style >Kept<header>Also kept</header>')).toBe('Kept Also kept');
    expect(htmlToText('<script>never closed')).toBe('never closed');
  });

  it('keeps a lone < as text', () => {
    expect(htmlToText('a < b and c')).toBe('a < b and c');
  });

  it('keeps non-English text intact, including characters that change length when lowercased', () => {
    expect(htmlToText('<p>İstanbul — Zoë 🎉</p><style>x</style>Ñ')).toBe('İstanbul — Zoë 🎉\nÑ');
  });

  it('collapses blank lines and spaces', () => {
    expect(htmlToText('<p>  a  </p>\r\n\r\n\t<p>\tb</p>')).toBe('a\nb');
  });

  // These inputs took minutes with the old patterns, whose time grew with the square of the length.
  it.each([
    ['< with no >', '<'.repeat(400_000)],
    ['opening tags with no closing tag', '<head>'.repeat(70_000)],
    ['opening and broken closing tags', '<style></style'.repeat(30_000)],
    ['carriage returns with no newline', `a${'\r'.repeat(400_000)}b`],
    ['tabs and spaces', ` \t`.repeat(200_000)],
  ])('stays quick on %s', (_, html) => {
    quickly(() => htmlToText(html));
  });

  it('converts at most the first MAX_HTML_CHARS characters', () => {
    const text = quickly(() => htmlToText(`${'a'.repeat(MAX_HTML_CHARS)}NOT SHOWN`));
    expect(text).toHaveLength(MAX_HTML_CHARS);
    expect(text).not.toContain('NOT SHOWN');
  });
});

describe('safeFileName', () => {
  it('removes direction controls that disguise the real extension', () => {
    // Shown by Windows as "Invoiceexe.pdf".
    expect(safeFileName('Invoice‮fdp.exe', 'x')).toBe('Invoicefdp.exe');
  });

  it.each(
    [
      0x200b, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2061, 0x2062, 0x2063,
      0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff, 0x061c, 0x00ad,
    ].map((code) => [code.toString(16).toUpperCase().padStart(4, '0'), code]),
  )('removes the invisible character U+%s', (_, code) => {
    expect(safeFileName(`Re${String.fromCharCode(code)}port.pdf`, 'x')).toBe('Report.pdf');
  });

  it('falls back when nothing but invisible characters is left, and cannot hide a trailing dot', () => {
    expect(safeFileName('‮​﻿', 'Attachment 1')).toBe('Attachment 1');
    expect(safeFileName('notes.​', 'x')).toBe('notes');
  });

  it('keeps letters, accents and emoji', () => {
    const name = '🎉 Offre spéciale pour Zoë Ñúñez — 50 % 🛍️ Αθήνα 東京 مرحبا.pdf';
    expect(safeFileName(name, 'x')).toBe(name);
  });

  it('keeps the extension of a huge name, and is quick on one', () => {
    const name = quickly(() => safeFileName(`${'a'.repeat(500_000)}.pdf`, 'x'));
    expect(name).toHaveLength(150);
    expect(name.endsWith('.pdf')).toBe(true);
    expect(quickly(() => safeFileName(`x${'. '.repeat(200_000)}`, 'Attachment 1'))).toBe('Attachment 1');
  });

  it('gives unique names after removing invisible characters', () => {
    expect(uniqueSafeNames(['Report.pdf', 'Re​port.pdf'])).toEqual(['Report.pdf', 'Report (2).pdf']);
  });
});
