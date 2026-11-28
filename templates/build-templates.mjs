// Builds the four built-in Word templates: `npm run templates`.
//
//   templates/invoice.docx
//   templates/proof-of-service.docx
//   templates/investigation-report.docx
//   templates/surveillance-log.docx
//
// Each is an ordinary Word file. A placeholder is a plain tag in braces, such
// as {invoice_number}, which the app replaces with a value and a person
// filling the form in by hand types over. {#name} … {/name} repeats what is
// between for each row of a list (a table row, for line items), or shows it
// only when `name` has a value. {^name} … {/name} shows it only when `name`
// is empty. Every tag is listed in docs/TEMPLATES.md.
//
// The Word XML is written out by hand below, so the files are small, contain
// nothing hidden, and can be reviewed as code. Running the script again gives
// byte-for-byte the same files.
//
// US Letter, one-inch margins, Calibri (installed with Word on Windows),
// black text on white, no logo and no colour.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import PizZip from 'pizzip';

const here = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Measurements. Word measures in twentieths of a point ("twips"): 1440 to an
// inch. Font sizes are in half-points.

const PAGE_WIDTH = 12240; // 8.5 in
const PAGE_HEIGHT = 15840; // 11 in
const MARGIN = 1440; // 1 in
const TEXT_WIDTH = PAGE_WIDTH - 2 * MARGIN; // 9360: 6.5 in
const RULE = '808080'; // grey for table rules; text is always black

// ---------------------------------------------------------------------------
// Writing Word XML.

const xmlEscape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** True for Word XML built by the helpers here, as opposed to plain text to be written as a run. */
const isXml = (content) => content.startsWith('<w:');

/**
 * A run of text. Options: bold, italic, size (points), caps.
 * A tab in the text becomes a Word tab.
 */
function run(text, options = {}) {
  const props = [
    options.bold ? '<w:b/><w:bCs/>' : '',
    options.italic ? '<w:i/><w:iCs/>' : '',
    options.caps ? '<w:caps/>' : '',
    options.spacing ? `<w:spacing w:val="${options.spacing}"/>` : '',
    options.size ? `<w:sz w:val="${options.size * 2}"/><w:szCs w:val="${options.size * 2}"/>` : '',
  ].join('');
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  return text
    .split('\t')
    .map((part, index) => `${index > 0 ? `<w:r>${rPr}<w:tab/></w:r>` : ''}${part ? `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(part)}</w:t></w:r>` : ''}`)
    .join('');
}

/** A field such as PAGE or NUMPAGES, showing `shown` until Word updates it. */
const field = (instruction, shown, options = {}) =>
  `<w:fldSimple w:instr=" ${instruction} ">${run(shown, options)}</w:fldSimple>`;

/**
 * A paragraph. `content` is plain text (one run) or XML from `run`.
 * Options: style, align, keepNext, before/after (points), tabs ([{ pos, align }]),
 * borderBottom, borderTop, indent (twips), pageBreakBefore.
 */
function para(content = '', options = {}) {
  const runs = isXml(content) ? content : run(content, options.run);
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : '',
    options.keepNext ? '<w:keepNext/>' : '',
    options.keepLines ? '<w:keepLines/>' : '',
    options.borderBottom || options.borderTop
      ? `<w:pBdr>${options.borderTop ? `<w:top w:val="single" w:sz="${options.borderTop}" w:space="4" w:color="000000"/>` : ''}${options.borderBottom ? `<w:bottom w:val="single" w:sz="${options.borderBottom}" w:space="6" w:color="000000"/>` : ''}</w:pBdr>`
      : '',
    options.tabs ? `<w:tabs>${options.tabs.map((tab) => `<w:tab w:val="${tab.align ?? 'left'}" w:pos="${tab.pos}"/>`).join('')}</w:tabs>` : '',
    options.before !== undefined || options.after !== undefined
      ? `<w:spacing${options.before !== undefined ? ` w:before="${options.before * 20}"` : ''}${options.after !== undefined ? ` w:after="${options.after * 20}"` : ''}/>`
      : '',
    options.indent ? `<w:ind w:left="${options.indent}"/>` : '',
    options.align ? `<w:jc w:val="${options.align}"/>` : '',
  ].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs}</w:p>`;
}

/** A paragraph holding only a loop or condition tag. The app removes it when filling in. */
const marker = (tag) => para(tag, { style: 'Marker' });

/** A table cell. `content` is paragraph XML, or plain text for one TableText paragraph. */
function cell(content, options = {}) {
  const paragraphs = isXml(content) ? content : para(content, { style: options.style ?? 'TableText', align: options.align });
  const props = [
    `<w:tcW w:w="${options.width}" w:type="dxa"/>`,
    options.span ? `<w:gridSpan w:val="${options.span}"/>` : '',
    options.borders ? `<w:tcBorders>${options.borders}</w:tcBorders>` : '',
    `<w:vAlign w:val="${options.vAlign ?? 'top'}"/>`,
  ].join('');
  return `<w:tc><w:tcPr>${props}</w:tcPr>${paragraphs}</w:tc>`;
}

/** A table row. Options: header (repeats at the top of each page), keepTogether. */
function row(cells, options = {}) {
  const props = [options.header ? '<w:tblHeader/>' : '', options.keepTogether ? '<w:cantSplit/>' : ''].join('');
  return `<w:tr>${props ? `<w:trPr>${props}</w:trPr>` : ''}${cells.join('')}</w:tr>`;
}

/**
 * A table the full width of the text. `kind`:
 * - 'grid': rules between rows and under the header, none down the sides.
 * - 'form': label and value pairs with light rules between rows.
 * Neither has a rule along the top, where it would double the rule under a heading.
 * - 'plain': no rules at all (layout only).
 */
function table(widths, rows, kind = 'grid') {
  const total = widths.reduce((a, b) => a + b, 0);
  if (total !== TEXT_WIDTH) throw new Error(`Table columns add up to ${total}, not ${TEXT_WIDTH}.`);
  const line = (side, size) => `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="${RULE}"/>`;
  const none = (side) => `<w:${side} w:val="nil"/>`;
  const borders =
    kind === 'plain'
      ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(none).join('')
      : [none('top'), none('left'), line('bottom', 4), none('right'), line('insideH', 4), none('insideV')].join('');
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    `<w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblCellMar><w:top w:w="${kind === 'plain' ? 0 : 60}" w:type="dxa"/><w:left w:w="${kind === 'plain' ? 0 : 100}" w:type="dxa"/>` +
    `<w:bottom w:w="${kind === 'plain' ? 0 : 60}" w:type="dxa"/><w:right w:w="${kind === 'plain' ? 0 : 100}" w:type="dxa"/></w:tblCellMar>` +
    `<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
    `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>` +
    rows.join('') +
    '</w:tbl>'
  );
}

/** The heading row of a grid table: bold, with a heavier rule beneath, repeated on each page. */
function headerRow(labels, widths, aligns = []) {
  const under = `<w:bottom w:val="single" w:sz="8" w:space="0" w:color="000000"/>`;
  return row(
    labels.map((label, index) =>
      cell(para(label, { style: 'TableHeader', align: aligns[index] }), { width: widths[index], borders: under, vAlign: 'bottom' }),
    ),
    { header: true, keepTogether: true },
  );
}

/**
 * A grid table whose body is one row repeated for each item in `list`.
 * `cells` are the tags of each column. `{#list}` and `{/list}` sit in
 * different cells of the row, so Word shows the whole row once per item.
 * `{#list}` goes at the start of the widest column, where it fits on one
 * line in the empty template; `{/list}` closes the last column.
 */
function loopTable(list, headings, widths, cells, aligns = []) {
  const last = cells.length - 1;
  const opener = widths.indexOf(Math.max(...widths));
  if (opener === last) throw new Error(`The widest column of the ${list} table must not be the last.`);
  const body = row(
    cells.map((tag, index) =>
      cell(
        para(`${index === opener ? `{#${list}}` : ''}${tag}${index === last ? `{/${list}}` : ''}`, { style: 'TableText', align: aligns[index] }),
        { width: widths[index] },
      ),
    ),
  );
  return table(widths, [headerRow(headings, widths, aligns), body]);
}

const LABEL_WIDTH = 2700;
const VALUE_WIDTH = TEXT_WIDTH - LABEL_WIDTH;

/**
 * A label and value table. Each entry is [label, tag] or [label, tag, { optional }].
 * An optional row is wrapped in a condition on its own tag, so it is left
 * out when there is nothing to show.
 */
function formTable(entries) {
  return table(
    [LABEL_WIDTH, VALUE_WIDTH],
    entries.map(([label, tag, options = {}], index) => {
      const name = tag.replace(/[{}]/g, '');
      const open = options.optional ? `{#${name}}` : '';
      const close = options.optional ? `{/${name}}` : '';
      // Each row keeps with the next, so a short table is not split across two pages.
      const keepNext = index < entries.length - 1;
      return row(
        [
          cell(para(`${open}${label}`, { style: 'TableLabel', keepNext }), { width: LABEL_WIDTH }),
          cell(para(`${tag}${close}`, { style: 'TableText', keepNext }), { width: VALUE_WIDTH }),
        ],
        { keepTogether: options.keepTogether ?? false },
      );
    }),
    'form',
  );
}

/** The business name and details at the top of every document. */
function letterhead() {
  return para('{business_name}', { style: 'Letterhead' }) + para('{business_details}', { style: 'LetterheadDetails' });
}

const heading = (text, level = 1) => para(text, { style: `Heading${level}` });

// ---------------------------------------------------------------------------
// The package around the document.

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function documentXml(body) {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${body}` +
    `<w:sectPr><w:footerReference w:type="default" r:id="rId3"/>` +
    `<w:pgSz w:w="${PAGE_WIDTH}" w:h="${PAGE_HEIGHT}"/>` +
    `<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="720" w:footer="576" w:gutter="0"/>` +
    `<w:cols w:space="720"/></w:sectPr></w:body></w:document>`
  );
}

/** The footer: what the document is, and the page number. */
function footerXml(label) {
  const content =
    run(label ? `${label}\t` : '\t', { size: 9 }) + run('Page ', { size: 9 }) + field('PAGE', '1', { size: 9 }) + run(' of ', { size: 9 }) + field('NUMPAGES', '1', { size: 9 });
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr ${NS}>` +
    para(content, { style: 'Footer', tabs: [{ pos: TEXT_WIDTH, align: 'right' }], borderTop: 4 }) +
    '</w:ftr>'
  );
}

function style(id, name, { type = 'paragraph', basedOn = 'Normal', next, pPr = '', rPr = '', extra = '' } = {}) {
  return (
    `<w:style w:type="${type}" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>` +
    (id !== 'Normal' && basedOn ? `<w:basedOn w:val="${basedOn}"/>` : '') +
    (next ? `<w:next w:val="${next}"/>` : '') +
    `<w:qFormat/>${extra}` +
    (pPr ? `<w:pPr>${pPr}</w:pPr>` : '') +
    (rPr ? `<w:rPr>${rPr}</w:rPr>` : '') +
    '</w:style>'
  );
}

const size = (points) => `<w:sz w:val="${points * 2}"/><w:szCs w:val="${points * 2}"/>`;
const spacing = (before, after, line = 264) => `<w:spacing w:before="${before * 20}" w:after="${after * 20}" w:line="${line}" w:lineRule="auto"/>`;

const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ${NS}>` +
  '<w:docDefaults><w:rPrDefault><w:rPr>' +
  '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>' +
  `<w:color w:val="000000"/>${size(11)}<w:lang w:val="en-US"/>` +
  `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>${spacing(0, 6)}</w:pPr></w:pPrDefault></w:docDefaults>` +
  style('Normal', 'Normal') +
  style('Letterhead', 'Letterhead', { pPr: `${spacing(0, 2)}<w:keepNext/>`, rPr: `<w:b/><w:bCs/>${size(16)}` }) +
  style('LetterheadDetails', 'Letterhead details', {
    pPr: `${spacing(0, 18, 252)}<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="8" w:color="000000"/></w:pBdr>`,
    rPr: size(10),
  }) +
  style('DocTitle', 'Document title', { next: 'Normal', pPr: `${spacing(6, 2)}<w:keepNext/>`, rPr: `<w:b/><w:bCs/><w:caps/><w:spacing w:val="20"/>${size(18)}` }) +
  style('Subtitle', 'Document subtitle', { next: 'Normal', pPr: `${spacing(0, 14)}<w:keepNext/>`, rPr: size(12) }) +
  style('Heading1', 'heading 1', {
    next: 'Normal',
    pPr: `<w:keepNext/><w:keepLines/>${spacing(18, 6)}<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="2" w:color="${RULE}"/></w:pBdr><w:outlineLvl w:val="0"/>`,
    rPr: `<w:b/><w:bCs/>${size(13)}`,
  }) +
  style('Heading2', 'heading 2', { next: 'Normal', pPr: `<w:keepNext/><w:keepLines/>${spacing(14, 4)}<w:outlineLvl w:val="1"/>`, rPr: `<w:b/><w:bCs/>${size(12)}` }) +
  style('Heading3', 'heading 3', { next: 'Normal', pPr: `<w:keepNext/><w:keepLines/>${spacing(10, 3)}<w:outlineLvl w:val="2"/>`, rPr: `<w:b/><w:bCs/>${size(11)}` }) +
  style('TableText', 'Table text', { pPr: spacing(0, 0, 252), rPr: size(10) }) +
  style('TableLabel', 'Table label', { basedOn: 'TableText', pPr: spacing(0, 0, 252), rPr: `<w:b/><w:bCs/>${size(10)}` }) +
  style('TableHeader', 'Table heading', { basedOn: 'TableText', pPr: `${spacing(0, 0, 252)}<w:keepNext/>`, rPr: `<w:b/><w:bCs/>${size(10)}` }) +
  style('Label', 'Small label', { pPr: `${spacing(0, 2)}<w:keepNext/>`, rPr: `<w:b/><w:bCs/><w:caps/><w:spacing w:val="10"/>${size(9)}` }) +
  style('Note', 'Note', { pPr: spacing(4, 6), rPr: `<w:i/><w:iCs/>${size(10)}` }) +
  style('Marker', 'Template marker', { pPr: spacing(0, 0), rPr: `${size(8)}` }) +
  style('Footer', 'footer', { pPr: spacing(0, 0), rPr: size(9) }) +
  '</w:styles>';

const SETTINGS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings ${NS}>` +
  '<w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>' +
  '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>' +
  '</w:settings>';

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
  '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
  '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
  '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
  '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
  '</Types>';

const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
  '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
  '</Relationships>';

const DOCUMENT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>' +
  '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
  '</Relationships>';

const coreXml = (title) =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
  'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
  `<dc:title>${xmlEscape(title)}</dc:title></cp:coreProperties>`;

const APP_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
  '<Application>PIToolkit</Application></Properties>';

/** A fixed date for every entry in the zip, so the output never changes between runs. */
const FIXED_DATE = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));

function writeTemplate(fileName, { title, body, footer }) {
  const zip = new PizZip();
  const add = (path, text) => zip.file(path, text, { date: FIXED_DATE, createFolders: false });
  add('[Content_Types].xml', CONTENT_TYPES);
  add('_rels/.rels', ROOT_RELS);
  add('docProps/core.xml', coreXml(title));
  add('docProps/app.xml', APP_XML);
  add('word/document.xml', documentXml(body));
  add('word/styles.xml', STYLES);
  add('word/settings.xml', SETTINGS);
  add('word/footer1.xml', footerXml(footer));
  add('word/_rels/document.xml.rels', DOCUMENT_RELS);
  const bytes = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
  writeFileSync(join(here, fileName), bytes);
  console.log(`Wrote templates/${fileName} (${bytes.length} bytes)`);
}

// ---------------------------------------------------------------------------
// The invoice.

function invoice() {
  const half = TEXT_WIDTH / 2;
  const rightTab = [{ pos: half - 100, align: 'right' }];
  const meta = (label, tag) => para(`${label}\t${tag}`, { style: 'TableText', tabs: rightTab, after: 2 });
  const parties = table(
    [half, half],
    [
      row([
        cell(
          para('Bill to', { style: 'Label' }) +
            para('{bill_to_name}', { style: 'TableText', run: { bold: true, size: 11 }, after: 1 }) +
            para('{bill_to_address}', { style: 'TableText' }),
          { width: half },
        ),
        cell(
          meta('Invoice number', '{invoice_number}') +
            meta('Invoice date', '{issue_date}') +
            marker('{#due_date}') +
            meta('Due date', '{due_date}') +
            marker('{/due_date}') +
            meta('Case', '{case_title}') +
            marker('{#client_reference}') +
            meta('Your reference', '{client_reference}') +
            marker('{/client_reference}'),
          { width: half },
        ),
      ]),
    ],
    'plain',
  );

  const widths = [1450, 4050, 1360, 1250, 1250];
  const aligns = ['left', 'left', 'right', 'right', 'right'];
  // As in loopTable: the row repeats for each line; {#lines} opens the widest column.
  const lines = row(
    [
      cell(para('{date}', { style: 'TableText' }), { width: widths[0] }),
      cell(para('{#lines}{description}', { style: 'TableText' }), { width: widths[1] }),
      cell(para('{quantity}', { style: 'TableText', align: 'right' }), { width: widths[2] }),
      cell(para('{rate}', { style: 'TableText', align: 'right' }), { width: widths[3] }),
      cell(para('{amount}{/lines}', { style: 'TableText', align: 'right' }), { width: widths[4] }),
    ],
  );
  const totalBorder = `<w:top w:val="single" w:sz="8" w:space="0" w:color="000000"/>`;
  const total = row(
    [
      cell(para('Total', { style: 'TableLabel', align: 'right', run: { bold: true, size: 11 } }), {
        width: widths[0] + widths[1] + widths[2] + widths[3],
        span: 4,
        borders: totalBorder,
      }),
      cell(para('{total}', { style: 'TableLabel', align: 'right', run: { bold: true, size: 11 } }), { width: widths[4], borders: totalBorder }),
    ],
    { keepTogether: true },
  );
  const items = table(widths, [headerRow(['Date', 'Description', 'Hours or qty', 'Rate', 'Amount'], widths, aligns), lines, total]);

  const body = [
    letterhead(),
    para('Invoice', { style: 'DocTitle' }),
    marker('{#is_void}'),
    para('Void. This invoice has been voided and is kept as a record. Nothing is owed on it.', { style: 'Note', run: { bold: true } }),
    marker('{/is_void}'),
    para('', { after: 4 }),
    parties,
    para('', { after: 8 }),
    items,
    marker('{#total_note}'),
    para('{total_note}', { style: 'Note' }),
    marker('{/total_note}'),
    marker('{#is_paid}'),
    para('Paid in full on {paid_date}. Thank you.', { style: 'Note', run: { bold: true } }),
    marker('{/is_paid}'),
    marker('{#notes}'),
    heading('Notes', 2),
    para('{notes}'),
    marker('{/notes}'),
  ].join('');
  return { title: 'Invoice', body, footer: 'Invoice {invoice_number}' };
}

// ---------------------------------------------------------------------------
// The proof of service. It states the recorded facts and leaves a marked line
// for the declaration the PI's court requires; it adds no legal wording.

function proofOfService() {
  const attemptWidths = [1000, 1400, 1000, 2350, 1450, 2160];
  const attemptWidthsNoNotes = [1000, 1400, 1000, 3960, 2000];
  const half = TEXT_WIDTH / 2;
  const signatureLine = `<w:top w:val="single" w:sz="6" w:space="0" w:color="000000"/>`;
  const signature = table(
    [half - 360, 720, half - 360],
    [
      row(
        [
          cell(para('', { style: 'TableText', after: 22 }), { width: half - 360 }),
          cell(para('', { style: 'TableText' }), { width: 720 }),
          cell(para('', { style: 'TableText', after: 22 }), { width: half - 360 }),
        ],
        { keepTogether: true },
      ),
      row(
        [
          cell(para('Signature', { style: 'TableText' }), { width: half - 360, borders: signatureLine }),
          cell(para('', { style: 'TableText' }), { width: 720 }),
          cell(para('Date', { style: 'TableText' }), { width: half - 360, borders: signatureLine }),
        ],
        { keepTogether: true },
      ),
    ],
    'plain',
  );

  const body = [
    letterhead(),
    para('{document_title}', { style: 'DocTitle', align: 'center' }),
    para('{case_title}', { style: 'Subtitle', align: 'center' }),
    heading('Case'),
    formTable([
      ['Case', '{case_title}'],
      ['Court', '{court}'],
      ['County', '{county}'],
      ['State', '{state}'],
      ['Court case number', '{court_case_number}'],
      ['Jurisdiction', '{jurisdiction}', { optional: true }],
      ['Client', '{client_name}'],
    ]),
    heading('Documents'),
    para('{documents}'),
    heading('Recipient'),
    formTable([
      ['Name', '{recipient_name}'],
      ['Address given for service', '{service_address}'],
    ]),
    marker('{#served}'),
    heading('Service'),
    formTable([
      ['Date served', '{served_date}'],
      ['Time served', '{served_time}'],
      ['Method', '{service_method}'],
      ['Address where served', '{served_address}'],
      ['Person served', '{person_served}'],
      ['Relationship to recipient', '{relationship}'],
      ['Description of person served', '{person_description}'],
    ]),
    marker('{/served}'),
    marker('{^served}'),
    heading('Outcome'),
    formTable([
      ['Status', '{status}'],
      ['Notes', '{outcome_notes}'],
    ]),
    marker('{/served}'),
    heading('Attempts ({attempt_count})'),
    marker('{#has_attempts}'),
    // The notes column only when the investigator chose to include the notes on each attempt.
    marker('{#include_notes}'),
    loopTable('attempts', ['Attempt', 'Date', 'Time', 'Address', 'Outcome', 'Notes'], attemptWidths, [
      '{number}',
      '{date}',
      '{time}',
      '{address}',
      '{outcome}',
      '{notes}',
    ]),
    marker('{/include_notes}'),
    marker('{^include_notes}'),
    loopTable('attempts', ['Attempt', 'Date', 'Time', 'Address', 'Outcome'], attemptWidthsNoNotes, [
      '{number}',
      '{date}',
      '{time}',
      '{address}',
      '{outcome}',
    ]),
    marker('{/include_notes}'),
    marker('{/has_attempts}'),
    marker('{^has_attempts}'),
    para('No attempts were recorded.'),
    marker('{/has_attempts}'),
    heading('Declaration'),
    para('[Add the declaration your court requires]', { run: { bold: true }, keepNext: true }),
    para('', { keepNext: true, after: 6 }),
    signature,
    para('', { after: 4 }),
    formTable([
      ['Name', '{server_name}', { keepTogether: true }],
      ['License number', '{server_license_number}', { keepTogether: true }],
      ['Business', '{business_name}', { keepTogether: true }],
    ]),
  ].join('');
  return { title: 'Proof of service', body, footer: '{document_title}: {recipient_name}' };
}

// ---------------------------------------------------------------------------
// The investigation report.

function investigationReport() {
  const entryWidths = [1700, 5460, 2200];
  const serviceWidths = [1900, 3260, 1200, 3000];

  const body = [
    letterhead(),
    para('Investigation report', { style: 'DocTitle' }),
    para('{case_title}', { style: 'Subtitle' }),
    formTable([
      ['Case', '{case_title}'],
      ['Client', '{client_name}', { optional: true }],
      ['Client reference', '{client_reference}', { optional: true }],
      ['Case type', '{case_type}'],
      ['Court', '{court}', { optional: true }],
      ['County', '{county}', { optional: true }],
      ['State', '{state}', { optional: true }],
      ['Court case number', '{court_case_number}', { optional: true }],
      ['Jurisdiction', '{jurisdiction}', { optional: true }],
      ['Report date', '{report_date}'],
      ['Prepared by', '{prepared_by}'],
    ]),

    marker('{#include_summary}'),
    heading('Summary'),
    para('{case_summary}'),
    marker('{/include_summary}'),

    marker('{#include_surveillance}'),
    heading('Surveillance'),
    marker('{^sessions}'),
    para('No surveillance was recorded on this case.'),
    marker('{/sessions}'),
    marker('{#sessions}'),
    heading('Session {number}: {date}', 2),
    formTable([
      ['Subject', '{subject}', { optional: true }],
      ['Location', '{location}', { optional: true }],
      ['Investigator', '{investigator}', { optional: true }],
      ['Conditions', '{conditions}', { optional: true }],
      ['Started', '{started}', { optional: true }],
      ['Ended', '{ended}', { optional: true }],
    ]),
    heading('Log', 3),
    marker('{#has_entries}'),
    loopTable('entries', ['Time', 'Observation', 'Location'], entryWidths, ['{time}', '{observation}', '{location}']),
    marker('{/has_entries}'),
    marker('{^has_entries}'),
    para('No log entries were recorded for this session.'),
    marker('{/has_entries}'),
    marker('{#summary}'),
    heading('Session summary', 3),
    para('{summary}'),
    marker('{/summary}'),
    marker('{/sessions}'),
    marker('{/include_surveillance}'),

    marker('{#include_evidence}'),
    heading('Evidence'),
    marker('{^evidence}'),
    para('No evidence was recorded on this case.'),
    marker('{/evidence}'),
    marker('{#evidence}'),
    heading('{number}. {title}', 3),
    formTable([
      ['Kind', '{kind}'],
      ['Collected', '{collected}', { optional: true }],
      ['Location', '{location}', { optional: true }],
      ['Source', '{source}', { optional: true }],
      ['Description', '{description}', { optional: true }],
      ['Lighting', '{site_lighting}', { optional: true }],
      ['Traffic', '{site_traffic}', { optional: true }],
      ['Measurements', '{site_measurements}', { optional: true }],
      ['Surveillance session', '{session}', { optional: true }],
      ['Files', '{files}', { optional: true }],
    ]),
    marker('{/evidence}'),
    marker('{/include_evidence}'),

    marker('{#include_service}'),
    heading('Service of papers'),
    marker('{#has_service_jobs}'),
    loopTable('service_jobs', ['Recipient', 'Documents', 'Status', 'Result'], serviceWidths, [
      '{recipient}',
      '{documents}',
      '{status}',
      '{result}',
    ]),
    marker('{/has_service_jobs}'),
    marker('{^has_service_jobs}'),
    para('No service of papers was recorded on this case.'),
    marker('{/has_service_jobs}'),
    marker('{/include_service}'),

    marker('{#include_findings}'),
    heading('Findings'),
    para(''),
    marker('{/include_findings}'),

    marker('{#include_conclusion}'),
    heading('Conclusion'),
    para(''),
    marker('{/include_conclusion}'),
  ].join('');
  return { title: 'Investigation report', body, footer: 'Investigation report: {case_title}' };
}

// ---------------------------------------------------------------------------
// The surveillance log: one session, or every session of the case, each
// with its times, who and where, and the log in time order.

function surveillanceLog() {
  const entryWidths = [1700, 5460, 2200];

  const body = [
    letterhead(),
    para('Surveillance log', { style: 'DocTitle' }),
    para('{case_title}', { style: 'Subtitle' }),
    formTable([
      ['Case', '{case_title}'],
      ['Client', '{client_name}', { optional: true }],
      ['Client reference', '{client_reference}', { optional: true }],
      ['Court', '{court}', { optional: true }],
      ['County', '{county}', { optional: true }],
      ['State', '{state}', { optional: true }],
      ['Court case number', '{court_case_number}', { optional: true }],
      ['Jurisdiction', '{jurisdiction}', { optional: true }],
      ['Sessions', '{covers}'],
      ['Total time', '{total_length}', { optional: true }],
      ['Date of this log', '{report_date}'],
      ['Prepared by', '{prepared_by}'],
    ]),

    marker('{^sessions}'),
    para('No surveillance was recorded on this case.'),
    marker('{/sessions}'),
    marker('{#sessions}'),
    heading('Session {number}: {date}'),
    formTable([
      ['Started', '{started}', { optional: true }],
      ['Ended', '{ended}', { optional: true }],
      ['Length', '{length}', { optional: true }],
      ['Subject', '{subject}', { optional: true }],
      ['Location', '{location}', { optional: true }],
      ['Investigator', '{investigator}', { optional: true }],
      ['Conditions', '{conditions}', { optional: true }],
    ]),
    heading('Log', 2),
    marker('{#has_entries}'),
    loopTable('entries', ['Time', 'Observation', 'Location'], entryWidths, ['{time}', '{observation}', '{location}']),
    marker('{/has_entries}'),
    marker('{^has_entries}'),
    para('No log entries were recorded for this session.'),
    marker('{/has_entries}'),
    marker('{#summary}'),
    heading('Session summary', 2),
    para('{summary}'),
    marker('{/summary}'),
    marker('{/sessions}'),
  ].join('');
  return { title: 'Surveillance log', body, footer: 'Surveillance log: {case_title}' };
}

writeTemplate('invoice.docx', invoice());
writeTemplate('proof-of-service.docx', proofOfService());
writeTemplate('investigation-report.docx', investigationReport());
writeTemplate('surveillance-log.docx', surveillanceLog());
