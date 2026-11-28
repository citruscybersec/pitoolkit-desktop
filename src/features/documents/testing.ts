// Helpers for this feature's tests only. Never imported by the app.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DOMParser } from '@xmldom/xmldom';
import PizZip from 'pizzip';

import { TEMPLATE_FILES, type TemplateId } from './templateFiles';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** A built-in template's bytes, read from templates/ in the repository. */
export function builtInTemplateBytes(id: TemplateId): Uint8Array {
  return new Uint8Array(readFileSync(join(root, 'templates', TEMPLATE_FILES[id])));
}

/** The file at `relative` (from the repository root) as text. */
export function repositoryText(relative: string): string {
  return readFileSync(join(root, relative), 'utf8');
}

/**
 * The tags a template uses, as a tree: `{ invoice_number: {}, lines: { date: {}, … } }`.
 * Reads the text of the document and its footers in order and follows the
 * sections: a tag inside {#lines} … {/lines} is a key of each line. As in
 * docxtemplater, a section opened and closed in different cells of one table
 * row covers the whole row, so its opening tag is moved to the row's start.
 */
export function templateTags(bytes: Uint8Array): Record<string, Record<string, unknown>> {
  const zip = new PizZip(bytes);
  const parts = Object.keys(zip.files).filter((name) => /^word\/(document|footer\d*|header\d*)\.xml$/.test(name)).sort();
  const pieces: string[] = [];
  for (const name of parts) {
    const xml = new DOMParser().parseFromString(zip.file(name)!.asText(), 'text/xml') as unknown as Document;
    const walk = (node: Node) => {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType !== 1) continue;
        const element = child as Element;
        if (element.namespaceURI === W && element.localName === 'tr') {
          let row = '';
          const ps = element.getElementsByTagNameNS(W, 'p');
          for (let i = 0; i < ps.length; i += 1) row += paragraphText(ps[i]);
          for (const match of [...row.matchAll(/\{#([^{}]+)\}/g)]) {
            if (row.includes(`{/${match[1]}}`)) row = `${match[0]}${row.replace(match[0], '')}`;
          }
          pieces.push(row);
        } else if (element.namespaceURI === W && element.localName === 'p') {
          pieces.push(paragraphText(element));
        } else {
          walk(element);
        }
      }
    };
    walk(xml.documentElement);
  }
  const text = pieces.join('\n');
  const root: Record<string, Record<string, unknown>> = {};
  const stack: Record<string, Record<string, unknown>>[] = [root];
  const names: string[] = [];
  for (const match of text.matchAll(/\{([#^/]?)([^{}]*)\}/g)) {
    const [, kind, raw] = match;
    const name = raw.trim();
    const top = stack[stack.length - 1];
    if (kind === '/') {
      if (names.pop() !== name) throw new Error(`Unbalanced section {/${name}}`);
      stack.pop();
    } else {
      top[name] ??= {};
      if (kind === '#' || kind === '^') {
        stack.push(top[name] as Record<string, Record<string, unknown>>);
        names.push(name);
      }
    }
  }
  if (names.length > 0) throw new Error(`Unclosed sections: ${names.join(', ')}`);
  return root;
}

/** A minimal Word file whose body is `bodyXml` (paragraphs and tables). */
export function makeDocx(bodyXml: string, footerXml?: string): Uint8Array {
  const zip = new PizZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      (footerXml
        ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
        : '') +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document ${ns}><w:body>${bodyXml}${footerXml ? '<w:sectPr><w:footerReference w:type="default" r:id="rId1"/></w:sectPr>' : ''}</w:body></w:document>`,
  );
  if (footerXml) {
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
        '</Relationships>',
    );
    zip.file('word/footer1.xml', `<?xml version="1.0" encoding="UTF-8"?><w:ftr ${ns}>${footerXml}</w:ftr>`);
  }
  return zip.generate({ type: 'uint8array' });
}

/** A paragraph of plain text, for `makeDocx`. */
export const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

export interface OpenedDocument {
  /** The parsed `word/document.xml`. */
  document: Document;
  /** Every paragraph's text, with a line break as `\n`, in order. Footers follow the body. */
  paragraphs: string[];
  /** All the text, paragraphs joined with `\n`. */
  text: string;
  /** The paragraphs of the body that are not in a table, such as headings. */
  bodyParagraphs: string[];
  /** Every table: its rows, each a list of cell texts. */
  tables: string[][][];
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function paragraphText(paragraph: Element): string {
  let text = '';
  const walk = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      const element = child as Element;
      // Paragraph and run settings (tab stops, fonts) are not text.
      if (element.localName === 'pPr' || element.localName === 'rPr') continue;
      if (element.namespaceURI === W && element.localName === 't') text += element.textContent ?? '';
      else if (element.namespaceURI === W && element.localName === 'br') text += '\n';
      else if (element.namespaceURI === W && element.localName === 'tab') text += '\t';
      else walk(element);
    }
  };
  walk(paragraph);
  return text;
}

/**
 * Unzips a Word file and parses its XML parts, failing the test if any part
 * is not well-formed XML.
 */
export function openDocx(bytes: Uint8Array): OpenedDocument {
  const zip = new PizZip(bytes);
  const parse = (path: string): Document => {
    const problems: string[] = [];
    const xml = zip.file(path)!.asText();
    const parsed = new DOMParser({
      onError: (level: string, message: string) => {
        if (level !== 'warning') problems.push(message);
      },
    }).parseFromString(xml, 'text/xml') as unknown as Document;
    if (problems.length > 0) throw new Error(`${path} is not well-formed XML: ${problems.join('; ')}`);
    return parsed;
  };
  const document = parse('word/document.xml');
  const parts = [document];
  for (const name of Object.keys(zip.files).filter((n) => /^word\/(footer|header)\d*\.xml$/.test(n)).sort()) parts.push(parse(name));
  for (const name of Object.keys(zip.files).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))) parse(name);

  const paragraphs: string[] = [];
  for (const part of parts) {
    const list = part.getElementsByTagNameNS(W, 'p');
    for (let i = 0; i < list.length; i += 1) paragraphs.push(paragraphText(list[i]));
  }
  const bodyParagraphs: string[] = [];
  const bodyList = document.getElementsByTagNameNS(W, 'p');
  for (let i = 0; i < bodyList.length; i += 1) {
    let inTable = false;
    for (let up = bodyList[i].parentNode; up; up = up.parentNode) {
      if ((up as Element).localName === 'tbl') inTable = true;
    }
    if (!inTable) bodyParagraphs.push(paragraphText(bodyList[i]));
  }
  const tables: string[][][] = [];
  const tableList = document.getElementsByTagNameNS(W, 'tbl');
  for (let i = 0; i < tableList.length; i += 1) {
    const rows: string[][] = [];
    const rowList = tableList[i].getElementsByTagNameNS(W, 'tr');
    for (let r = 0; r < rowList.length; r += 1) {
      const cells: string[] = [];
      const cellList = rowList[r].getElementsByTagNameNS(W, 'tc');
      for (let c = 0; c < cellList.length; c += 1) {
        const ps = cellList[c].getElementsByTagNameNS(W, 'p');
        const texts: string[] = [];
        for (let k = 0; k < ps.length; k += 1) texts.push(paragraphText(ps[k]));
        cells.push(texts.join('\n'));
      }
      rows.push(cells);
    }
    tables.push(rows);
  }
  return { document, paragraphs, text: paragraphs.join('\n'), bodyParagraphs, tables };
}
