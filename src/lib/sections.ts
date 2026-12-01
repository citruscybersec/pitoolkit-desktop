// The sections of the app a PI can switch off: the list, which ones are off,
// and a store the shell and the screens can follow.
//
// Switching a section off only hides it. Its records stay in the database
// exactly as they were, and come back when it is switched on again.
//
// This file knows nothing of features. A feature says which section it
// belongs to (`section` in src/shared/feature.ts), and the registry leaves out
// what belongs to a section that is off.

import { useSyncExternalStore } from 'react';

import { describeUnknownError, log } from './log';
import { getSetting, SECTIONS_OFF, setSetting } from './settings';

export interface Section {
  id: string;
  /** As the PI reads it, e.g. "Client updates". */
  name: string;
  /** One line under the name in Settings. */
  description: string;
}

/** Every section that can be switched off, in the order Settings shows them. All are on to start with. */
export const SECTIONS = [
  { id: 'service', name: 'Service of process', description: 'Jobs to serve papers, their attempts and proofs of service.' },
  { id: 'surveillance', name: 'Surveillance', description: 'Surveillance sessions and their logs, on each case.' },
  { id: 'evidence', name: 'Evidence', description: 'Evidence items and their files, on each case.' },
  { id: 'emails', name: 'Emails', description: 'Emails saved to a case, and new cases started from an email.' },
  { id: 'billing', name: 'Billing', description: 'Time, expenses, service fees and invoices.' },
  { id: 'updates', name: 'Client updates', description: 'The updates you give clients, and reminders when the next is due.' },
  { id: 'documents', name: 'Documents', description: 'Word documents made from a case, such as reports and invoices.' },
  { id: 'export', name: 'Export', description: 'Copying your records into spreadsheet files.' },
] as const satisfies readonly Section[];

export type SectionId = (typeof SECTIONS)[number]['id'];

const IDS: readonly string[] = SECTIONS.map((section) => section.id);

/** Whether `value` names a section this version knows. */
export function isSectionId(value: string): value is SectionId {
  return IDS.includes(value);
}

/** The section's name as the PI reads it. */
export function sectionName(id: SectionId): string {
  return SECTIONS.find((section) => section.id === id)?.name ?? id;
}

/** The stored value read as a set. An id this version does not know is ignored. */
export function parseSectionsOff(value: string | null): Set<SectionId> {
  const off = new Set<SectionId>();
  for (const part of (value ?? '').split(',')) {
    const id = part.trim();
    if (isSectionId(id)) off.add(id);
  }
  return off;
}

/** The set as stored, in the order of `SECTIONS`. */
export function formatSectionsOff(off: ReadonlySet<SectionId>): string {
  return SECTIONS.map((section) => section.id)
    .filter((id) => off.has(id))
    .join(',');
}

let off: ReadonlySet<SectionId> = new Set();
const listeners = new Set<() => void>();
let writing: Promise<unknown> = Promise.resolve();

function publish(next: ReadonlySet<SectionId>): void {
  off = next;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // A screen's listener must not stop the others hearing of the change.
    }
  }
}

/** Whether a section is on. Something with no section (`undefined`) is always on. */
export function isSectionOn(id: SectionId | undefined): boolean {
  return id === undefined || !off.has(id);
}

/** The sections that are off now. The same set object until something changes. */
export function getSectionsOff(): ReadonlySet<SectionId> {
  return off;
}

/** Calls `listener` after any section is switched on or off. Returns an unsubscribe function. */
export function subscribeToSections(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads the saved choice. Never rejects: if it cannot be read, every section stays on. */
export async function loadSections(): Promise<void> {
  try {
    publish(parseSectionsOff(await getSetting(SECTIONS_OFF)));
  } catch (error) {
    log.error('The sections switched off could not be read; showing them all', { error: describeUnknownError(error) });
  }
}

/**
 * Switches a section on or off. The change applies at once and is then
 * saved. If saving fails, the section goes back as it was and this throws.
 */
export async function setSectionOn(id: SectionId, on: boolean): Promise<void> {
  if (isSectionOn(id) === on) return;
  const next = new Set(off);
  if (on) next.delete(id);
  else next.add(id);
  publish(next);
  log.info(on ? 'Section turned on' : 'Section turned off', { section: id });
  // One write at a time, each of the choice as it stands when it runs, so
  // quick changes are saved in order and the last one wins.
  const write = writing.then(() => setSetting(SECTIONS_OFF, formatSectionsOff(off)));
  writing = write.catch(() => undefined);
  try {
    await write;
  } catch (error) {
    const back = new Set(off);
    if (on) back.add(id);
    else back.delete(id);
    publish(back);
    throw error;
  }
}

/** For a React component: the sections that are off, redrawn when that changes. */
export function useSectionsOff(): ReadonlySet<SectionId> {
  return useSyncExternalStore(subscribeToSections, getSectionsOff, getSectionsOff);
}

/** For a React component: whether one section is on, redrawn when that changes. */
export function useSectionOn(id: SectionId): boolean {
  return !useSectionsOff().has(id);
}

/** For tests: sets which sections are off, without saving. */
export function setSectionsOffForTests(ids: readonly SectionId[]): void {
  publish(new Set(ids));
}
