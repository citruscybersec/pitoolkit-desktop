import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  MAX_READ_BYTES,
  OPEN_AFTER_ASKING,
  OPEN_WITHOUT_ASKING,
  caseFilePath,
  openFile,
  previewOpenKind,
  registerPreviewFolder,
} from './files';

const RUST = readFileSync(join(__dirname, '..', '..', 'crates', 'casefiles', 'src', 'lib.rs'), 'utf8');

/** The quoted words in the Rust constant `name`. */
function rustList(name: string): string[] {
  const match = new RegExp(`const ${name}: &\\[&str\\] = &\\[([\\s\\S]*?)\\];`).exec(RUST);
  if (!match) throw new Error(`${name} not found in crates/casefiles`);
  return [...match[1].replace(/\/\/[^\n]*/g, '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

describe('the open rule in preview', () => {
  it('uses exactly the lists the desktop uses', () => {
    expect([...OPEN_WITHOUT_ASKING].sort()).toEqual(rustList('OPEN_WITHOUT_ASKING').sort());
    expect([...OPEN_AFTER_ASKING].sort()).toEqual(rustList('OPEN_AFTER_ASKING').sort());
    const limit = /pub const MAX_READ_BYTES: u64 = (\d+) \* 1024 \* 1024;/.exec(RUST);
    expect(Number(limit?.[1]) * 1024 * 1024).toBe(MAX_READ_BYTES);
  });

  it('decides like the desktop for the tricky names the Rust tests cover', () => {
    expect(previewOpenKind('Complaint.pdf')).toBe('open');
    expect(previewOpenKind('REPORT.PDF')).toBe('open');
    expect(previewOpenKind('page.HTML')).toBe('askFirst');
    for (const name of [
      'setup.exe',
      'Complaint.pdf.exe',
      'invoice.pdf.exe.',
      'photo.jpg ',
      'notes.txt:stream.exe',
      'notes.txt::$DATA',
      'README',
      'Invoice\u202Efdp.exe',
      'Report\u200B.pdf',
      'macro.docm',
      'link.lnk',
      'data.xyz',
      'tab\t.pdf',
      'report.pdｆ',
    ]) {
      expect(previewOpenKind(name), name).toBe('refuse');
    }
  });

  it('reports a refused file and a web page without opening anything', async () => {
    registerPreviewFolder('Z:\\Open test', [
      { name: 'run.exe', size: 1 },
      { name: 'page.htm', size: 1 },
      { name: 'photo.jpg', size: 1 },
    ]);
    expect(await openFile(caseFilePath('Z:\\Open test', 'run.exe'))).toBe('refused');
    expect(await openFile(caseFilePath('Z:\\Open test', 'run.exe'), { webPageConfirmed: true })).toBe('refused');
    expect(await openFile(caseFilePath('Z:\\Open test', 'page.htm'))).toBe('askFirst');
    await expect(openFile(caseFilePath('Z:\\Open test', 'page.htm'), { webPageConfirmed: true })).rejects.toThrow(/installed app/);
    await expect(openFile(caseFilePath('Z:\\Open test', 'photo.jpg'))).rejects.toThrow(/installed app/);
    await expect(openFile(caseFilePath('Z:\\Open test', 'gone.jpg'))).rejects.toThrow(/cannot be found/);
  });

  it('joins a name onto a folder with the folder’s own separator', () => {
    expect(caseFilePath('Z:\\Cases\\Smith', 'a.pdf')).toBe('Z:\\Cases\\Smith\\a.pdf');
    expect(caseFilePath('Z:\\Cases\\Smith\\', 'a.pdf')).toBe('Z:\\Cases\\Smith\\a.pdf');
    expect(caseFilePath('/home/pi/cases', 'a.pdf')).toBe('/home/pi/cases/a.pdf');
  });
});
