import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestDb } from '../test/db';
import { setDbForTests } from './db';
import { clearSessionLogForTests, sessionLogLines } from './log';
import {
  SECTIONS,
  formatSectionsOff,
  getSectionsOff,
  isSectionOn,
  loadSections,
  parseSectionsOff,
  setSectionOn,
  setSectionsOffForTests,
  subscribeToSections,
} from './sections';
import { SECTIONS_OFF, getSetting, setSetting } from './settings';

beforeEach(async () => {
  await createTestDb();
  setSectionsOffForTests([]);
  clearSessionLogForTests();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  setSectionsOffForTests([]);
  vi.restoreAllMocks();
});

describe('the sections', () => {
  it('are the eight the PI can switch off, each with a name and one line', () => {
    expect(SECTIONS.map((section) => section.id)).toEqual([
      'service', 'surveillance', 'evidence', 'emails', 'billing', 'updates', 'documents', 'export',
    ]);
    expect(SECTIONS.map((section) => section.name)).toEqual([
      'Service of process', 'Surveillance', 'Evidence', 'Emails', 'Billing', 'Client updates', 'Documents', 'Export',
    ]);
    for (const section of SECTIONS) {
      expect(section.description).toMatch(/^[A-Z].*\.$/);
      expect(section.description.length).toBeLessThan(80);
    }
  });

  it('are all on when nothing was ever saved', async () => {
    await loadSections();
    expect(getSectionsOff().size).toBe(0);
    for (const section of SECTIONS) expect(isSectionOn(section.id)).toBe(true);
    // Something with no section is always on.
    expect(isSectionOn(undefined)).toBe(true);
  });

  it('keep the choice across a restart, storing only the ones that are off', async () => {
    await setSectionOn('billing', false);
    await setSectionOn('service', false);
    expect(await getSetting(SECTIONS_OFF)).toBe('service,billing');

    setSectionsOffForTests([]);
    await loadSections();
    expect([...getSectionsOff()].sort()).toEqual(['billing', 'service']);
    expect(isSectionOn('billing')).toBe(false);
    expect(isSectionOn('evidence')).toBe(true);

    await setSectionOn('billing', true);
    expect(await getSetting(SECTIONS_OFF)).toBe('service');
    await setSectionOn('service', true);
    expect(await getSetting(SECTIONS_OFF)).toBe('');
  });

  it('ignore an id this version does not know, and spaces', async () => {
    await setSetting(SECTIONS_OFF, ' mileage, evidence ,,EXPORT,export');
    await loadSections();
    expect([...getSectionsOff()].sort()).toEqual(['evidence', 'export']);
    expect(parseSectionsOff(null).size).toBe(0);
    expect(parseSectionsOff('').size).toBe(0);
  });

  it('start a section added in a later version on, since only the ones off are stored', async () => {
    // Saved by a version that had only some of today's sections, with two of them off.
    await setSetting(SECTIONS_OFF, 'billing,documents');
    await loadSections();
    for (const id of ['service', 'surveillance', 'evidence', 'emails', 'updates', 'export'] as const) {
      expect(isSectionOn(id)).toBe(true);
    }
  });

  it('write the ids in a fixed order', () => {
    expect(formatSectionsOff(new Set(['export', 'service', 'documents'] as const))).toBe('service,documents,export');
  });

  it('apply a change at once, tell the listeners, and log only the section id', async () => {
    const heard: boolean[] = [];
    const stop = subscribeToSections(() => heard.push(isSectionOn('surveillance')));
    const saving = setSectionOn('surveillance', false);
    // Before the save has finished.
    expect(isSectionOn('surveillance')).toBe(false);
    await saving;
    await setSectionOn('surveillance', false); // no change: nothing heard, nothing logged
    await setSectionOn('surveillance', true);
    stop();
    await setSectionOn('surveillance', false);
    expect(heard).toEqual([false, true]);

    const lines = sessionLogLines().filter((line) => line.includes('Section turned'));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Section turned off');
    expect(lines[0]).toContain('section=surveillance');
    expect(lines[1]).toContain('Section turned on');
  });

  it('save quick changes in order, so the last one wins', async () => {
    await Promise.all([
      setSectionOn('billing', false),
      setSectionOn('export', false),
      setSectionOn('billing', true),
      setSectionOn('documents', false),
    ]);
    expect(await getSetting(SECTIONS_OFF)).toBe('documents,export');
  });

  it('put a section back as it was when the choice cannot be saved', async () => {
    const failing = { select: () => Promise.reject(new Error('locked')), execute: () => Promise.reject(new Error('locked')) };
    setDbForTests(failing as never);
    await expect(setSectionOn('evidence', false)).rejects.toThrow('locked');
    expect(isSectionOn('evidence')).toBe(true);
  });

  it('stay all on when the saved choice cannot be read', async () => {
    setDbForTests({ select: () => Promise.reject(new Error('locked')), execute: () => Promise.reject(new Error('locked')) } as never);
    await loadSections();
    expect(getSectionsOff().size).toBe(0);
    expect(sessionLogLines().some((line) => line.includes('The sections switched off could not be read'))).toBe(true);
  });
});
