export interface ChangelogBlock {
  kind: 'paragraph' | 'bullet';
  text: string;
}
export interface ChangelogSection {
  title: string;
  blocks: ChangelogBlock[];
}
export interface ChangelogEntry {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  /** As written, e.g. "26 November 2026". */
  dateText: string;
  intro: string[];
  sections: ChangelogSection[];
  /** The entry's text without its version heading. */
  markdown: string;
}
export class ChangelogError extends Error {
  line: number | null;
  constructor(message: string, line?: number);
}
export function parseDateText(text: string): string | null;
export function parseChangelog(text: string): ChangelogEntry[];
export function findEntry(entries: ChangelogEntry[], version: string): ChangelogEntry | null;
