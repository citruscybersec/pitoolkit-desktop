import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';

import { TemplateError, renderDocument } from './engine';
import { makeDocx, openDocx, p } from './testing';

const cell = (text: string) => `<w:tc><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;
const tableXml = (rows: string[][]) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl>${p('')}`;

async function renderText(body: string, data: Record<string, unknown>) {
  return openDocx(await renderDocument(makeDocx(body), data as never));
}

async function failure(template: Uint8Array, data: Record<string, unknown> = {}): Promise<TemplateError> {
  try {
    await renderDocument(template, data as never);
  } catch (error) {
    expect(error).toBeInstanceOf(TemplateError);
    return error as TemplateError;
  }
  throw new Error('Expected the template to be refused.');
}

describe('renderDocument', () => {
  it('fills tags, and leaves a tag with no value empty rather than "undefined"', async () => {
    const doc = await renderText(p('Invoice {number} for {client}.') + p('[{missing}]'), { number: 'INV-1001' });
    expect(doc.paragraphs).toEqual(['Invoice INV-1001 for .', '[]']);
    expect(doc.text).not.toContain('undefined');
    expect(doc.text).not.toContain('{');
  });

  it('inserts values as text: markup characters, tag-like text and line breaks appear exactly as typed', async () => {
    const value = 'Smith & Sons <LLC> "quoted" {client} {#x}{/x} {@raw}\r\nSecond line\rThird line\nFourth';
    const doc = await renderText(p('{value}'), { value, client: 'NOT USED' });
    expect(doc.paragraphs).toEqual([
      'Smith & Sons <LLC> "quoted" {client} {#x}{/x} {@raw}\nSecond line\nThird line\nFourth',
    ]);
  });

  it('drops characters that Word files cannot hold instead of corrupting the file', async () => {
    const doc = await renderText(p('{value}'), { value: 'bell\u0007 and null\u0000 end' });
    expect(doc.paragraphs).toEqual(['bell and null end']);
  });

  it('repeats a table row for each item, and a list with no items leaves the header row in a well-formed table', async () => {
    // As in the built-in templates: the section opens in one cell and closes in another, so the whole row repeats.
    const body = tableXml([
      ['Date', 'Description', 'Amount'],
      ['{date}', '{#lines}{description}', '{amount}{/lines}'],
    ]);
    const filled = await renderText(body, {
      lines: [
        { date: 'a', description: 'one', amount: '$1.00' },
        { date: 'b', description: 'two', amount: '$2.00' },
      ],
    });
    expect(filled.tables[0]).toEqual([
      ['Date', 'Description', 'Amount'],
      ['a', 'one', '$1.00'],
      ['b', 'two', '$2.00'],
    ]);
    const empty = await renderText(body, { lines: [] });
    expect(empty.tables[0]).toEqual([['Date', 'Description', 'Amount']]);
  });

  it('shows a section only when its value is set, and an inverted section only when it is not', async () => {
    const body = p('{#notes}') + p('Notes: {notes}') + p('{/notes}') + p('{^notes}No notes.{/notes}');
    expect((await renderText(body, { notes: 'Call first' })).paragraphs).toEqual(['Notes: Call first', '']);
    expect((await renderText(body, { notes: '' })).paragraphs).toEqual(['No notes.']);
    expect((await renderText(body, {})).paragraphs).toEqual(['No notes.']);
  });

  it('fills tags in the footer too', async () => {
    const bytes = makeDocx(p('Body'), p('Invoice {number}'));
    const doc = openDocx(await renderDocument(bytes, { number: 'INV-7' }));
    expect(doc.paragraphs).toEqual(['Body', 'Invoice INV-7']);
  });
});

describe('a template cannot run code', () => {
  it('refuses an expression in a tag, naming it, and never evaluates it', async () => {
    const globals = globalThis as { pwned?: number };
    delete globals.pwned;
    const evil = "{constructor.constructor('globalThis.pwned = 1')()}";
    const error = await failure(makeDocx(p(evil)), { x: 'text' });
    expect(error.message).toContain(evil);
    expect(error.message).toContain('not a plain name');
    expect(globals.pwned).toBeUndefined();

    const method = await failure(makeDocx(p('{x.toString()}')), { x: 'text' });
    expect(method.message).toContain('{x.toString()}');
    const sum = await failure(makeDocx(p('{a + b}')), { a: '1', b: '2' });
    expect(sum.message).toContain('{a + b}');
  });

  it('reads only the data’s own values: inherited names such as constructor are empty', async () => {
    const doc = await renderText(p('[{constructor}][{toString}][{hasOwnProperty}][{valueOf}]'), { value: 'x' });
    expect(doc.paragraphs).toEqual(['[][][][]']);
    // Inside a section on a text value, the text's own properties are not reachable either.
    const inner = await renderText(p('{#value}[{length}]{/value}'), { value: 'abc' });
    expect(inner.paragraphs).toEqual(['[]']);
    expect((await failure(makeDocx(p('{__proto__}')))).message).toContain('{__proto__} is not a plain name');
  });

  it('refuses a raw Word code tag, so typed text can never become document markup', async () => {
    const error = await failure(makeDocx(p('{@notes}')), { notes: '<w:p/>' });
    expect(error.message).toContain('{@notes}');
    expect(error.message).toContain('{notes}');
  });
});

describe('templates that cannot be used', () => {
  it('says plainly when the file is not a Word document', async () => {
    const text = await failure(new TextEncoder().encode('This is a plain text file, not a Word file.'));
    expect(text.message).toMatch(/^The template is not a Word document \(\.docx\)/);

    const zip = new PizZip();
    zip.file('hello.txt', 'a zip that is not a Word file');
    const otherZip = await failure(zip.generate({ type: 'uint8array' }));
    expect(otherZip.message).toMatch(/^The template is not a Word document/);

    expect((await failure(new Uint8Array())).message).toMatch(/^The template is not a Word document/);
  });

  it('names a tag with no closing brace', async () => {
    const error = await failure(makeDocx(p('Dear {client_name, thank you.')));
    expect(error.message).toContain('“{client_name,”');
    expect(error.message).toContain('no closing brace');
    expect(error.message).toContain('Correct the template in Word');
  });

  it('names a section that is opened but never closed, or closed but never opened', async () => {
    expect((await failure(makeDocx(p('{#lines}') + p('{date}')))).message).toContain('{#lines} is never closed');
    expect((await failure(makeDocx(p('{date}{/lines}')))).message).toContain('{/lines} closes a section that was never opened');
  });

  it('names a stray closing brace', async () => {
    expect((await failure(makeDocx(p('Total} due')))).message).toContain('closing brace “}” with no opening brace');
  });
});
