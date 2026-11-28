import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDb } from '../../lib/db';
import { BUSINESS_NAME, FIRST_START, getSetting, setSetting } from '../../lib/settings';
import { createCase } from '../../shared/cases';
import { createContact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import { loadFirstStart } from './gate';
import { hasRecords, readBusinessName, readGuideState, rememberGuideState } from './repo';

beforeEach(async () => {
  await createTestDb();
  vi.restoreAllMocks();
});

describe('whether the records are in use', () => {
  it('is false on a new database', async () => {
    expect(await hasRecords()).toBe(false);
  });

  it('is true with a case', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    expect(await hasRecords()).toBe(true);
  });

  it('is true with only a contact', async () => {
    await createContact({ name: 'Dana Example', kind: 'person' });
    expect(await hasRecords()).toBe(true);
  });
});

describe('what the guide remembers', () => {
  it('reads nothing until something is stored, then what was stored', async () => {
    expect(await readGuideState()).toBeNull();
    await rememberGuideState('skipped');
    expect(await readGuideState()).toBe('skipped');
    expect(await getSetting(FIRST_START)).toBe('skipped');
    await setSetting(BUSINESS_NAME, 'Example Investigations');
    expect(await readBusinessName()).toBe('Example Investigations');
  });
});

describe('deciding at start', () => {
  it('shows on a new install and marks it open', async () => {
    expect(await loadFirstStart(false)).toBe(true);
    expect(await readGuideState()).toBe('open');
    // Opening again part-way through: still shows.
    expect(await loadFirstStart(false)).toBe(true);
  });

  it('quietly marks an install with cases as not needed, and then never shows', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    expect(await loadFirstStart(false)).toBe(false);
    expect(await readGuideState()).toBe('not-needed');
    expect(await loadFirstStart(false)).toBe(false);
  });

  it('quietly marks an install with a business name as not needed', async () => {
    await setSetting(BUSINESS_NAME, 'Example Investigations');
    expect(await loadFirstStart(false)).toBe(false);
    expect(await readGuideState()).toBe('not-needed');
  });

  it('does not show, and changes nothing, when the records cannot be read', async () => {
    const db = await getDb();
    vi.spyOn(db, 'select').mockRejectedValue(new Error('database is locked'));
    expect(await loadFirstStart(false)).toBe(false);
    vi.restoreAllMocks();
    expect(await readGuideState()).toBeNull();
  });

  it('shows when preview asks for it, without storing anything', async () => {
    await createCase({ title: 'Example v. Sample', folderPath: 'Z:\\Cases\\Example' });
    expect(await loadFirstStart(true)).toBe(true);
    expect(await readGuideState()).toBeNull();
  });
});
