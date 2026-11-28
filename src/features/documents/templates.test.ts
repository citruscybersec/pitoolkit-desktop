import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listCaseFiles, readFile, registerPreviewFolder, saveDroppedFile } from '../../lib/files';
import { updateCase } from '../../shared/cases';
import { addEntry, createSession } from '../surveillance/repo';
import { createTestDb } from '../../test/db';
import { sessionLogLines } from '../../lib/log';
import { createDocument } from './create';
import {
  ALL_REPORT_SECTIONS,
  prepareInvestigationReport,
  prepareInvoice,
  prepareProofOfService,
  prepareSurveillanceLog,
  type PreparedDocument,
} from './data';
import type { TemplateRow } from './engine';
import { seedBusiness, seedCase, type SeededCase } from './fixtures';
import { TEMPLATE_FILES, TEMPLATE_IDS, type TemplateId } from './templateFiles';
import { builtInTemplateBytes, chooseTemplates, copyBuiltInTemplates, loadTemplate, setTemplatesFolder } from './templates';
import { builtInTemplateBytes as templateFromDisk, makeDocx, openDocx, p, repositoryText, templateTags } from './testing';

const root = fileURLToPath(new URL('../../../', import.meta.url));

let seeded: SeededCase;
let folderCount = 0;

/** A fresh simulated folder, so tests never share files. */
function newFolder(label: string): string {
  folderCount += 1;
  const path = `Z:\\Test ${folderCount} ${label}`;
  registerPreviewFolder(path, []);
  return path;
}

beforeEach(async () => {
  // Built-in templates are fetched by URL in the app; here the URL is read from the repository.
  vi.stubGlobal('fetch', async (url: string) => new Response(readFileSync(`${root}${url.replace(/^\//, '')}`)));
  await createTestDb();
  await seedBusiness();
  seeded = await seedCase();
  registerPreviewFolder(seeded.folderPath, []);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function preparedFor(id: TemplateId): Promise<PreparedDocument> {
  if (id === 'invoice') return prepareInvoice(seeded.sentInvoiceId);
  if (id === 'proof-of-service') return prepareProofOfService(seeded.servedJobId);
  if (id === 'surveillance-log') return prepareSurveillanceLog(seeded.caseId, null);
  return prepareInvestigationReport(seeded.caseId);
}

/** Creates the document and opens what was saved. */
async function createAndOpen(prepared: PreparedDocument) {
  const created = await createDocument(prepared);
  return { created, doc: openDocx(await readFile(created.file.path)) };
}

// ---------------------------------------------------------------------------

type Tree = Record<string, Record<string, unknown>>;

/**
 * Checks each tag in `tags` has a value in `scopes` (the innermost list item
 * first, then the levels around it, as docxtemplater looks them up), and
 * returns the problems.
 */
function unsuppliedTags(tags: Tree, scopes: TemplateRow[], path: string): string[] {
  const problems: string[] = [];
  for (const [name, children] of Object.entries(tags)) {
    const owner = scopes.find((scope) => Object.prototype.hasOwnProperty.call(scope, name));
    if (!owner) {
      problems.push(`${path}{${name}}`);
      continue;
    }
    const value = owner[name];
    const nested = children as Tree;
    if (Object.keys(nested).length === 0) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) problems.push(`${path}{${name}} has no items to check`);
      for (const item of value as TemplateRow[]) problems.push(...unsuppliedTags(nested, [item, ...scopes], `${path}${name}.`));
    } else {
      // A condition: the tags inside it are read from the same level.
      problems.push(...unsuppliedTags(nested, scopes, path));
    }
  }
  return [...new Set(problems)];
}

/** Every key in the data, at every level. */
function dataKeys(row: TemplateRow): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(row)) {
    keys.push(key);
    if (Array.isArray(value)) for (const item of value) if (typeof item === 'object') keys.push(...dataKeys(item as TemplateRow));
  }
  return [...new Set(keys)];
}

function allTagNames(tags: Tree): string[] {
  return Object.entries(tags).flatMap(([name, children]) => [name, ...allTagNames(children as Tree)]);
}

const DOC_SECTIONS: Record<TemplateId, string> = {
  invoice: '## Invoice (`invoice.docx`)',
  'proof-of-service': '## Proof of service (`proof-of-service.docx`)',
  'investigation-report': '## Investigation report (`investigation-report.docx`)',
  'surveillance-log': '## Surveillance log (`surveillance-log.docx`)',
};

/** The tags documented for a template in docs/TEMPLATES.md: its own section and the values on every document. */
function documentedTags(id: TemplateId): Set<string> {
  const docs = repositoryText('docs/TEMPLATES.md');
  const section = (heading: string) => {
    const start = docs.indexOf(heading);
    expect(start, `docs/TEMPLATES.md has the heading ${heading}`).toBeGreaterThanOrEqual(0);
    const next = docs.indexOf('\n## ', start + heading.length);
    return docs.slice(start, next === -1 ? undefined : next);
  };
  const text = section('## Values on every document') + section(DOC_SECTIONS[id]);
  return new Set([...text.matchAll(/`\{([a-z_]+)\}`|\{([a-z_]+)\}`/g)].map((m) => m[1] ?? m[2]));
}

describe('the built-in templates', () => {
  for (const id of TEMPLATE_IDS) {
    it(`${TEMPLATE_FILES[id]}: every tag has a value, and every value is used or documented`, async () => {
      const tags = templateTags(templateFromDisk(id)) as Tree;
      const { data } = await preparedFor(id);
      expect(unsuppliedTags(tags, [data], '')).toEqual([]);

      const used = new Set(allTagNames(tags));
      const documented = documentedTags(id);
      const keys = dataKeys(data);
      expect(keys.filter((key) => !used.has(key) && !documented.has(key))).toEqual([]);
      // And nothing documented that the app does not supply.
      expect([...documented].filter((tag) => !keys.includes(tag))).toEqual([]);
      // Every tag in the template is documented, so a PI reading the docs sees them all.
      expect([...used].filter((tag) => !documented.has(tag))).toEqual([]);
    });

    it(`${TEMPLATE_FILES[id]}: the file from the app is the same as the one in templates/`, async () => {
      expect(await builtInTemplateBytes(id)).toEqual(templateFromDisk(id));
    });

    it(`${TEMPLATE_FILES[id]}: filled with real records it is a valid Word file with no tag left`, async () => {
      const { doc } = await createAndOpen(await preparedFor(id));
      expect(doc.text).not.toMatch(/[{}]/);
      expect(doc.text).not.toContain('undefined');
      expect(doc.text).not.toContain('[object');
    });

    it(`${TEMPLATE_FILES[id]}: filled with no values at all it is still valid, with every tag empty`, async () => {
      const { renderDocument } = await import('./engine');
      const doc = openDocx(await renderDocument(templateFromDisk(id), {}));
      expect(doc.text).not.toMatch(/[{}]/);
      expect(doc.text).not.toContain('undefined');
    });
  }

  it('show readable blanks when opened unfilled, and the proof of service has the declaration line and no legal wording', () => {
    const invoice = openDocx(templateFromDisk('invoice'));
    expect(invoice.text).toContain('{invoice_number}');
    expect(invoice.text).toContain('{bill_to_name}');
    const proof = openDocx(templateFromDisk('proof-of-service')).text;
    expect(proof).toContain('[Add the declaration your court requires]');
    expect(proof).not.toMatch(/penalty of perjury|sworn|notary|subscribed|affiant|true and correct/i);
  });
});

describe('the filled documents', () => {
  it('invoice: every line with its amount, the discount, the stored total and the notes', async () => {
    const { doc } = await createAndOpen(await prepareInvoice(seeded.sentInvoiceId));
    const items = doc.tables.find((table) => table[0][0] === 'Date')!;
    expect(items).toEqual([
      ['Date', 'Description', 'Hours or qty', 'Rate', 'Amount'],
      ['Nov 20, 2026', 'Surveillance at the subject’s home and the hardware store', '7 h 30 min', '$85.00/hr', '$637.50'],
      ['Nov 24, 2026', 'Evening surveillance', '4 h 30 min', '$85.00/hr', '$382.50'],
      ['Nov 20, 2026', 'Mileage, 64 miles', '', '', '$44.80'],
      ['', 'Service of papers on Martin Okafor', '', 'Flat fee', '$75.00'],
      ['', 'Courtesy discount', '', '', '-$50.00'],
      ['Total', '$1,089.80'],
    ]);
    expect(doc.paragraphs).toContain('Marlow & Pierce LLP');
    expect(doc.paragraphs).toContain('1200 K Street, Suite 400\nSacramento, CA 95814');
    expect(doc.paragraphs).toContain('Please pay by check to Northgate Investigations.\nThank you for your business.');
    expect(doc.text).not.toContain('Void.');
    expect(doc.text).not.toContain('Paid in full');
  });

  it('invoice: an empty one keeps a well-formed table with its heading and total', async () => {
    await import('../billing/repo').then(({ voidInvoice }) => voidInvoice(seeded.sentInvoiceId, 'release'));
    const prepared = await prepareInvoice(seeded.sentInvoiceId);
    const { doc } = await createAndOpen({ ...prepared, data: { ...prepared.data, lines: [] } });
    const items = doc.tables.find((table) => table[0][0] === 'Date')!;
    expect(items).toEqual([['Date', 'Description', 'Hours or qty', 'Rate', 'Amount'], ['Total', '$1,089.80']]);
    expect(doc.text).toContain('Void. This invoice has been voided');
  });

  it('proof of service: the service details and both attempts, with the declaration line', async () => {
    const { doc } = await createAndOpen(await prepareProofOfService(seeded.servedJobId));
    expect(doc.paragraphs).toContain('Proof of service');
    expect(doc.text).toContain('[Add the declaration your court requires]');
    const attempts = doc.tables.find((table) => table[0][0] === 'Attempt')!;
    expect(attempts.slice(1).map((row) => row.slice(0, 5))).toEqual([
      ['1', 'Nov 21, 2026', '6:05 PM', '88 Elm Court, Elk Grove, CA 95624', 'No answer'],
      ['2', 'Nov 22, 2026', '7:40 AM', '88 Elm Court, Elk Grove, CA 95624', 'Served'],
    ]);
    const service = doc.tables.find((table) => table[0][0] === 'Date served')!;
    expect(service).toContainEqual(['Method', 'Personal service']);
    expect(doc.tables.find((table) => table[0][0] === 'Status')).toBeUndefined();
    expect(doc.paragraphs.at(-1)).toBe('Proof of service: Martin Okafor\tPage 1 of 1');
  });

  it('proof of service: with the notes left out, the attempts table has no Notes column and no note appears', async () => {
    const { doc } = await createAndOpen(await prepareProofOfService(seeded.servedJobId, { includeNotes: false }));
    const attempts = doc.tables.filter((table) => table[0][0] === 'Attempt');
    expect(attempts).toEqual([
      [
        ['Attempt', 'Date', 'Time', 'Address', 'Outcome'],
        ['1', 'Nov 21, 2026', '6:05 PM', '88 Elm Court, Elk Grove, CA 95624', 'No answer'],
        ['2', 'Nov 22, 2026', '7:40 AM', '88 Elm Court, Elk Grove, CA 95624', 'Served'],
      ],
    ]);
    expect(doc.text).not.toContain('Lights on');
    // With them in, there is one table, with its Notes column.
    const withNotes = (await createAndOpen(await prepareProofOfService(seeded.servedJobId))).doc;
    const tables = withNotes.tables.filter((table) => table[0][0] === 'Attempt');
    expect(tables).toHaveLength(1);
    expect(tables[0][0]).toEqual(['Attempt', 'Date', 'Time', 'Address', 'Outcome', 'Notes']);
    expect(tables[0][1][5]).toBe('Lights on, no answer. Left no card.');
  });

  it('proof of service: a job not served gives a record of attempts, without a service section', async () => {
    const { created, doc } = await createAndOpen(await prepareProofOfService(seeded.notServedJobId));
    expect(created.file.name).toBe('Record of service attempts - Dana Ruiz.docx');
    expect(doc.paragraphs).toContain('Record of service attempts');
    expect(doc.paragraphs).not.toContain('Proof of service');
    expect(doc.bodyParagraphs).not.toContain('Service');
    expect(doc.tables.find((table) => table[0][0] === 'Status')).toEqual([
      ['Status', 'Not served'],
      ['Notes', 'Neighbor said she moved out in October. No forwarding address found.'],
    ]);
  });

  it('report: sessions with their logs, evidence and service; optional rows with no value are left out', async () => {
    const { doc } = await createAndOpen(await prepareInvestigationReport(seeded.caseId));
    expect(doc.paragraphs).toContain('Session 1: Friday, November 20, 2026');
    expect(doc.paragraphs).toContain('Session 2: Tuesday, November 24, 2026');
    const logs = doc.tables.filter((table) => table[0][0] === 'Time');
    expect(logs.map((table) => table.length)).toEqual([6, 3]);
    expect(logs[1][2]).toEqual(['12:45 AM\nNov 25, 2026', 'Subject left and drove home.', '']);
    // The second session has no summary, so its heading is not there; the first has one.
    expect(doc.paragraphs.filter((text) => text === 'Session summary')).toHaveLength(1);
    // The site survey has no source, so there is no Source row in its table.
    const site = doc.tables.find((table) => table[0][1] === 'Site survey')!;
    expect(site.map((row) => row[0])).toEqual(['Kind', 'Collected', 'Location', 'Lighting', 'Traffic', 'Measurements']);
    expect(doc.paragraphs).toContain('Findings');
    expect(doc.paragraphs).toContain('Conclusion');
  });

  it('report: sections left out do not appear', async () => {
    const sections = { ...ALL_REPORT_SECTIONS, surveillance: false, evidence: false, findings: false, conclusion: false };
    const { doc } = await createAndOpen(await prepareInvestigationReport(seeded.caseId, sections));
    for (const heading of ['Surveillance', 'Evidence', 'Findings', 'Conclusion']) expect(doc.bodyParagraphs).not.toContain(heading);
    expect(doc.text).not.toContain('Session 1');
    expect(doc.bodyParagraphs).toContain('Summary');
    expect(doc.bodyParagraphs).toContain('Service of papers');
  });

  it('report: a case with no surveillance, evidence or service says so in each section', async () => {
    const bareCase = await import('../../shared/cases').then(({ createCase }) =>
      createCase({ title: 'Okafor background check', folderPath: newFolder('bare') }),
    );
    const { doc } = await createAndOpen(await prepareInvestigationReport(bareCase.id));
    expect(doc.paragraphs).toContain('No surveillance was recorded on this case.');
    expect(doc.paragraphs).toContain('No evidence was recorded on this case.');
    expect(doc.paragraphs).toContain('No service of papers was recorded on this case.');
  });

  it('report: hundreds of log entries and very long text all arrive intact', async () => {
    const session = await createSession({ caseId: seeded.caseId, sessionDate: '2026-11-25', startedAt: null, endedAt: null, subject: '', location: '', investigator: '', conditions: '', summary: '' });
    for (let n = 0; n < 400; n += 1) {
      const minutes = String(n % 60).padStart(2, '0');
      const hours = String(8 + Math.floor(n / 60)).padStart(2, '0');
      await addEntry({ sessionId: session.id, occurredAt: `2026-11-25T${hours}:${minutes}`, observation: `Observation ${n + 1}`, location: '' });
    }
    const long = `${'Very long observation with no end in sight. '.repeat(85)}End.`;
    await addEntry({ sessionId: session.id, occurredAt: '2026-11-25T23:59', observation: long, location: 'x'.repeat(190) });
    const { doc } = await createAndOpen(await prepareInvestigationReport(seeded.caseId));
    const logs = doc.tables.filter((table) => table[0][0] === 'Time');
    expect(logs[2]).toHaveLength(1 + 401);
    expect(logs[2][400][1]).toBe('Observation 400');
    expect(logs[2][401][1]).toBe(long.trim());
  });

  it('surveillance log: every session with its times, length, who and where, and its log in time order', async () => {
    const { created, doc } = await createAndOpen(await prepareSurveillanceLog(seeded.caseId, null));
    expect(created.file.name).toBe('Surveillance log - Harlow v. Brennan Logistics - all sessions.docx');
    expect(doc.paragraphs[0]).toBe('Northgate Investigations');
    expect(doc.paragraphs).toContain('Surveillance log');
    const header = doc.tables[0];
    expect(header).toContainEqual(['Sessions', 'All 2 sessions, oldest first']);
    expect(header).toContainEqual(['Total time', '12 h']);
    expect(header).toContainEqual(['Prepared by', 'Jane Q. Smith, License no. PI 28841']);
    expect(doc.bodyParagraphs).toContain('Session 1: Friday, November 20, 2026');
    expect(doc.bodyParagraphs).toContain('Session 2: Tuesday, November 24, 2026');
    const second = doc.tables.find((table) => table[0][1] === '9:00 PM')!;
    expect(second.slice(0, 3)).toEqual([
      ['Started', '9:00 PM'],
      ['Ended', '1:30 AM on Wednesday, November 25, 2026'],
      ['Length', '4 h 30 min'],
    ]);
    const logs = doc.tables.filter((table) => table[0][0] === 'Time');
    expect(logs.map((table) => table.length)).toEqual([6, 3]);
    expect(logs[0].slice(1).map((row) => row[0])).toEqual(['6:30 AM', '8:12 AM', '8:15 AM', '8:41 AM', '9:05 AM']);
    expect(doc.paragraphs.filter((text) => text === 'Session summary')).toHaveLength(1);
    expect(doc.paragraphs.at(-1)).toBe('Surveillance log: Harlow v. Brennan Logistics\tPage 1 of 1');
  });

  it('surveillance log: one session only, and a case with none says so', async () => {
    const sessions = await import('../surveillance/repo').then(({ listSessions }) => listSessions(seeded.caseId));
    const first = sessions[sessions.length - 1];
    const { created, doc } = await createAndOpen(await prepareSurveillanceLog(seeded.caseId, first.id));
    expect(created.file.name).toBe('Surveillance log - Harlow v. Brennan Logistics - 2026-11-20.docx');
    expect(doc.bodyParagraphs).toContain('Session 1: Friday, November 20, 2026');
    expect(doc.text).not.toContain('Session 2');
    expect(doc.tables[0]).toContainEqual(['Sessions', 'Session 1 of 2: November 20, 2026']);
    expect(doc.tables[0].map((row) => row[0])).not.toContain('Total time');

    const bareCase = await import('../../shared/cases').then(({ createCase }) =>
      createCase({ title: 'Okafor background check', folderPath: newFolder('no sessions') }),
    );
    const bare = await createAndOpen(await prepareSurveillanceLog(bareCase.id, null));
    expect(bare.doc.paragraphs).toContain('No surveillance was recorded on this case.');
    expect(bare.doc.tables[0].map((row) => row[0])).toEqual(['Case', 'Sessions', 'Date of this log', 'Prepared by']);
    expect(bare.doc.text).not.toMatch(/undefined|null|NaN|[{}]/);
  });

  it('text with markup characters, tag-like text and line breaks appears exactly as typed', async () => {
    const title = 'Smith & Sons <LLC> v. {client_name} "Doe"';
    await updateCase(seeded.caseId, { title, summary: 'First line\nSecond line & more <b>not bold</b>' });
    const { created, doc } = await createAndOpen(await prepareInvestigationReport(seeded.caseId));
    expect(doc.paragraphs).toContain(title);
    expect(doc.paragraphs).toContain('First line\nSecond line & more <b>not bold</b>');
    expect(created.file.name).toMatch(/^Investigation report - Smith & Sons - LLC - v. \{client_name\} - Doe - \d{4}-\d{2}-\d{2}\.docx$/);
  });
});

describe('creating a document', () => {
  it('saves into the case folder, never overwriting: a second copy gets (2)', async () => {
    const prepared = await prepareInvoice(seeded.sentInvoiceId);
    const first = await createDocument(prepared);
    const second = await createDocument(prepared);
    expect(first.file.name).toBe(prepared.fileName);
    expect(second.file.name).toBe(prepared.fileName.replace('.docx', ' (2).docx'));
    expect(first.folderPath).toBe(seeded.folderPath);
    const names = (await listCaseFiles(seeded.folderPath)).map((entry) => entry.name);
    expect(names).toEqual(expect.arrayContaining([first.file.name, second.file.name]));
    // Logged with its kind and case id only: no file name, no case title.
    const logged = sessionLogLines().filter((line) => line.includes('Document created'));
    expect(logged.at(-1)).toContain(`Document created (kind=invoice, template=built-in, caseId=${prepared.caseId})`);
    expect(logged.join('\n')).not.toContain(prepared.fileName.replace('.docx', ''));
  });

  it('creates nothing when the case folder cannot be reached', async () => {
    const prepared = { ...(await prepareInvoice(seeded.sentInvoiceId)), folderPath: '\\\\NAS\\Offline\\Harlow' };
    await expect(createDocument(prepared)).rejects.toThrow(
      'The case folder “\\\\NAS\\Offline\\Harlow” cannot be reached, so no document was created.',
    );
    await expect(listCaseFiles('\\\\NAS\\Offline\\Harlow')).rejects.toThrow('cannot be reached');
  });
});

describe('which template is used', () => {
  it('uses the built-in templates when no folder is set', async () => {
    const choices = await chooseTemplates();
    for (const id of TEMPLATE_IDS) expect(choices[id]).toEqual({ id, source: 'built-in', path: null, note: null, problem: false });
  });

  it('uses the PI’s own file when the folder has one of that name, and the built-in template for the rest', async () => {
    const folder = newFolder('templates');
    await saveDroppedFile(folder, 'INVOICE.docx', makeDocx(p('MY OWN INVOICE {invoice_number} for {bill_to_name}')));
    await setTemplatesFolder(folder);
    const choices = await chooseTemplates();
    expect(choices.invoice).toEqual({ id: 'invoice', source: 'own', path: `${folder}\\INVOICE.docx`, note: null, problem: false });
    expect(choices['proof-of-service']).toMatchObject({ source: 'built-in', problem: false });
    expect(choices['proof-of-service'].note).toContain('has no file named “proof-of-service.docx”');

    const { created, doc } = await createAndOpen(await prepareInvoice(seeded.sentInvoiceId));
    expect(created.template.source).toBe('own');
    const invoice = await import('../billing/repo').then(({ getInvoice }) => getInvoice(seeded.sentInvoiceId));
    expect(doc.paragraphs).toEqual([`MY OWN INVOICE ${invoice!.number} for Marlow & Pierce LLP`]);
  });

  it('falls back to the built-in template, and says so, when the folder cannot be reached', async () => {
    await setTemplatesFolder('\\\\NAS\\Templates');
    const choices = await chooseTemplates();
    expect(choices.invoice).toMatchObject({ source: 'built-in', problem: true });
    expect(choices.invoice.note).toContain('“\\\\NAS\\Templates” cannot be reached');
    const { created, doc } = await createAndOpen(await prepareInvoice(seeded.sentInvoiceId));
    expect(created.template.problem).toBe(true);
    expect(doc.text).toContain('Northgate Investigations');
  });

  it('falls back to the built-in template, and says so, when the PI’s file cannot be read', async () => {
    const folder = `Z:\\Test listed only`;
    registerPreviewFolder(folder, [{ name: 'invoice.docx', size: 1000 }]);
    await setTemplatesFolder(folder);
    const { choice, bytes } = await loadTemplate('invoice');
    expect(choice).toMatchObject({ source: 'built-in', problem: true });
    expect(choice.note).toContain(`Your template “${folder}\\invoice.docx” could not be read`);
    expect(bytes).toEqual(templateFromDisk('invoice'));
  });

  it('names the PI’s template when it is not a Word file or has a broken tag', async () => {
    const folder = newFolder('broken');
    await setTemplatesFolder(folder);
    await saveDroppedFile(folder, 'invoice.docx', new TextEncoder().encode('not really a Word file'));
    await expect(createDocument(await prepareInvoice(seeded.sentInvoiceId))).rejects.toThrow(
      `Your template “${folder}\\invoice.docx” could not be filled in. The template is not a Word document (.docx).`,
    );
    await saveDroppedFile(folder, 'proof-of-service.docx', makeDocx(p('Served on {served_date')));
    await expect(createDocument(await prepareProofOfService(seeded.servedJobId))).rejects.toThrow('“{served_date”');
  });
});

describe('copying the built-in templates', () => {
  it('copies all four, and never replaces a file already there', async () => {
    const folder = newFolder('copy');
    const mine = makeDocx(p('Mine'));
    await saveDroppedFile(folder, 'invoice.docx', mine);
    const report = await copyBuiltInTemplates(folder);
    expect(report).toEqual({
      copied: ['proof-of-service.docx', 'investigation-report.docx', 'surveillance-log.docx'],
      skipped: ['invoice.docx'],
    });
    expect(await readFile(`${folder}\\invoice.docx`)).toEqual(mine);
    expect(await readFile(`${folder}\\investigation-report.docx`)).toEqual(templateFromDisk('investigation-report'));

    expect(await copyBuiltInTemplates(folder)).toEqual({ copied: [], skipped: [...TEMPLATE_IDS.map((id) => TEMPLATE_FILES[id])] });
    expect((await listCaseFiles(folder)).map((entry) => entry.name).sort()).toEqual(
      ['investigation-report.docx', 'invoice.docx', 'proof-of-service.docx', 'surveillance-log.docx'],
    );
  });

  it('says plainly when the folder cannot be reached', async () => {
    await expect(copyBuiltInTemplates('\\\\NAS\\Gone')).rejects.toThrow('cannot be reached');
  });
});
