import { describe, expect, it } from 'vitest';
import { NEW_OUTLOOK_LINE, fromNewOutlook } from './drop';

// What each Outlook offers on a drop, as seen in the app's own drop reports.
// Classic Outlook: virtual files, which arrive as files. The new Outlook: one
// text note naming the rows that were dragged, and no file at all.
describe('a drop from the new Outlook', () => {
  it('is recognised by the note it offers in place of files', () => {
    expect(fromNewOutlook({ types: ['multimaillistconversationrows'], files: [] })).toBe(true);
    expect(fromNewOutlook({ types: ['multimaillistmessagerows'], files: [] })).toBe(true);
    expect(fromNewOutlook({ types: ['maillistrow'], files: [] })).toBe(true);
    expect(fromNewOutlook({ types: ['text/plain', 'MailListRow'], files: [] })).toBe(true);
  });

  it('is not claimed when files did arrive, whatever else was offered', () => {
    expect(fromNewOutlook({ types: ['Files', 'multimaillistconversationrows'], files: [{}] })).toBe(false);
  });

  it('is not claimed for classic Outlook, File Explorer, a web page, or nothing', () => {
    expect(fromNewOutlook({ types: ['Files'], files: [{}] })).toBe(false);
    expect(fromNewOutlook({ types: ['Files'], files: [] })).toBe(false);
    expect(fromNewOutlook({ types: ['text/plain', 'text/html', 'text/uri-list'], files: [] })).toBe(false);
    expect(fromNewOutlook({ types: ['email', 'mail'], files: [] })).toBe(false);
    expect(fromNewOutlook({ types: [], files: [] })).toBe(false);
  });

  it('is explained in one plain sentence', () => {
    expect(NEW_OUTLOOK_LINE).toBe('The new Outlook does not hand emails or attachments to other apps.');
  });
});
