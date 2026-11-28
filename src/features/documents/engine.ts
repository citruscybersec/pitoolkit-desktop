// Fills a Word template with values: the one place the document library is
// used. Loaded only when a document is first created (see create.ts), so the
// library is not part of the app's start-up.
//
// A template is a file from outside the app, so it must never be able to run
// code. docxtemplater's tags are read by a "parser"; the one below only looks
// up a plain name in the data, as text. A tag that is anything else, such as
// {x.toString()} or {constructor.constructor('return 1')()}, is refused with a
// message naming it. Nothing in a template is ever evaluated. Raw Word XML tags
// ({@name}) are refused too, so typed text can never become document markup.

import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';

/** A value the template can show: text, a yes/no for a condition, or a list of rows. */
export type TemplateValue = string | boolean | readonly TemplateRow[] | readonly string[];
export interface TemplateRow {
  [tag: string]: TemplateValue;
}
export type TemplateData = TemplateRow;

/** A template that could not be filled. The message names the problem in plain words. */
export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateError';
  }
}

/** The names a tag may use: letters, digits and underscores, starting with a letter. */
export const TAG_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

const NOT_WORD =
  'The template is not a Word document (.docx). Open it in Word, save it with “Save as” and the type “Word Document (*.docx)”, and try again.';

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

class TagNotAllowed extends Error {}

/**
 * docxtemplater's parser: given a tag's text, returns how to read its value.
 * Only own properties of plain data objects are read, so nothing inherited
 * (`constructor`, `toString`, `__proto__`) is reachable. `{.}` is the current
 * item of a list of plain text.
 */
export function parser(tag: string, context?: { tag?: { module?: string } }) {
  const name = tag.trim();
  if (context?.tag?.module === 'rawxml') {
    throw new TagNotAllowed(`{@${name}} would insert raw Word code. Use {${name}} instead.`);
  }
  if (name !== '.' && !TAG_NAME.test(name)) {
    throw new TagNotAllowed(`{${tag}} is not a plain name.`);
  }
  return {
    get(scope: unknown): unknown {
      if (name === '.') return typeof scope === 'string' ? scope : undefined;
      if (isPlainObject(scope) && hasOwn(scope, name)) return scope[name];
      // Not here: docxtemplater then looks in the enclosing list item, and so on up to the top.
      return undefined;
    },
  };
}

interface XtError {
  message?: string;
  properties?: {
    id?: string;
    xtag?: string;
    explanation?: string;
    file?: string;
    errors?: XtError[];
    rootError?: { message?: string };
  };
}

const where = (file: string | undefined) =>
  file && /footer/.test(file) ? ' in the footer' : file && /header/.test(file) ? ' in the header' : '';

/** One docxtemplater error, in plain words. */
function describe(error: XtError): string {
  const props = error.properties ?? {};
  const tag = props.xtag ?? '';
  const place = where(props.file);
  switch (props.id) {
    case 'unclosed_tag':
      return `The tag “{${tag}”${place} has no closing brace “}”.`;
    case 'unopened_tag':
      return `There is a closing brace “}” with no opening brace${place}, after “${tag}”.`;
    case 'unclosed_loop':
      return `The section {#${tag}}${place} is never closed. Add {/${tag}} where it should end.`;
    case 'unopened_loop':
      return `The tag {/${tag}}${place} closes a section that was never opened. Add {#${tag}} where it should start, or remove {/${tag}}.`;
    case 'closing_tag_does_not_match_opening_tag':
      return `A section${place} is closed with the wrong name near {/${tag}}. Each {#name} must be closed by {/name}.`;
    case 'duplicate_open_tag':
      return `The tag “{${tag}”${place} has two opening braces.`;
    case 'duplicate_close_tag':
      return `The tag “${tag}}”${place} has two closing braces.`;
    case 'scopeparser_compilation_failed': {
      const reason = props.rootError?.message ?? '';
      if (tag.trim() === '') return `The template has an empty tag {}${place}. Remove it.`;
      return `The tag ${reason || `{${tag}}`}${place} Tags may only use letters, digits and underscores, like {client_name}.`;
    }
    case 'unbalanced_loop_tags':
      return `The sections${place} are not nested correctly. Each {#name} must be closed by its {/name} before an outer section closes.`;
    case 'raw_xml_tag_should_be_only_text_in_paragraph':
      return `The tag {@${tag}}${place} would insert raw Word code. Use {${tag}} instead.`;
    default:
      return `${props.explanation ?? error.message ?? 'Part of the template could not be read.'}${tag ? ` (near the tag “${tag}”)` : ''}`;
  }
}

function templateError(error: unknown): TemplateError {
  const xt = error as XtError;
  const list = xt?.properties?.errors && xt.properties.errors.length > 0 ? xt.properties.errors : [xt];
  if (list.some((item) => item?.properties?.id === 'filetype_not_identified' || item?.properties?.id === 'filetype_not_handled')) {
    return new TemplateError(NOT_WORD);
  }
  const reasons = [...new Set(list.map(describe))];
  const shown = reasons.slice(0, 5);
  const more = reasons.length > shown.length ? ` There are ${reasons.length - shown.length} more problems like these.` : '';
  return new TemplateError(
    `The template has a mistake in its tags, so no document was made. ${shown.join(' ')}${more} Correct the template in Word and try again.`,
  );
}

/**
 * Fills `templateBytes` (a .docx) with `data` and returns the new document's
 * bytes. Every value is inserted as text: `<`, `&` and tag-like text such as
 * `{x}` appear exactly as typed, and line breaks become line breaks. A tag
 * the data does not supply is left empty. Throws `TemplateError` with a plain
 * message for a file that is not a Word document or a template with a broken tag.
 */
export async function renderDocument(templateBytes: Uint8Array, data: TemplateData): Promise<Uint8Array> {
  let zip: PizZip;
  try {
    zip = new PizZip(templateBytes);
  } catch {
    throw new TemplateError(NOT_WORD);
  }
  if (zip.file('word/document.xml') === null) throw new TemplateError(NOT_WORD);

  let doc: Docxtemplater;
  try {
    doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      stripInvalidXMLChars: true,
      errorLogging: false,
      // A tag with no value, at any level, is simply empty.
      nullGetter: () => '',
      parser,
    });
  } catch (error) {
    throw templateError(error);
  }
  try {
    doc.render(normalise(data) as Record<string, unknown>);
  } catch (error) {
    throw templateError(error);
  }
  return doc.getZip().generate({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Line endings typed on Windows (`\r\n`) or old Macs (`\r`) become one line break each. */
function normalise(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/\r\n?/g, '\n');
  if (Array.isArray(value)) return value.map(normalise);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = normalise(value[key]);
    return out;
  }
  return value;
}
