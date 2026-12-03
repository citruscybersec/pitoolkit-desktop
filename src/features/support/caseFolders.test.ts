// The support file's case folders: one list call across the app's bridge,
// however many cases, and the same words as before when the answer is slow or
// the check cannot be made.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setDbForTests } from '../../lib/db';
import { createTestDb } from '../../test/db';
import { buildSupportText, checkCaseFolders, gatherSupportFacts, NOT_AVAILABLE } from './report';

const bridge = vi.hoisted(() => ({
  one: 0,
  lists: [] as string[][],
  /** What the list call does instead of the preview's answer, when set. */
  answer: null as null | ((paths: readonly string[]) => Promise<number[]>),
}));

vi.mock('../../lib/files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/files')>();
  return {
    ...actual,
    folderExists: async (path: string) => {
      bridge.one += 1;
      return actual.folderExists(path);
    },
    unreachableFolders: async (paths: readonly string[]) => {
      bridge.lists.push([...paths]);
      return bridge.answer ? bridge.answer(paths) : actual.unreachableFolders(paths);
    },
  };
});

beforeEach(() => {
  bridge.one = 0;
  bridge.lists = [];
  bridge.answer = null;
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  setDbForTests(null);
});

async function seedCases(folders: string[]) {
  const db = await createTestDb();
  for (const [n, folder] of folders.entries()) {
    await db.execute('INSERT INTO cases (title, folder_path) VALUES ($1, $2)', [`Example case ${n + 1}`, folder]);
  }
}

describe('the support file’s case folders', () => {
  it('are checked in one call, however many cases there are, and counted by drive or share', async () => {
    await seedCases([
      ...Array.from({ length: 40 }, (_, n) => `Y:\\Cases\\Example ${n}`),
      '\\\\nas01\\cases\\Example',
      'Z:\\Cases\\Example',
    ]);
    bridge.answer = async (paths) => paths.flatMap((path, at) => (path.startsWith('Y:') && at % 4 === 0 ? [at] : []));
    const text = buildSupportText(await gatherSupportFacts(new Date(2026, 10, 27, 14, 5, 0)));
    expect(bridge.lists).toHaveLength(1);
    expect(bridge.lists[0]).toHaveLength(42);
    // No case folder is checked on its own (the saved folders are not set here).
    expect(bridge.one).toBe(0);
    expect(text).toContain('Case folders on Y:: 40 cases, 10 cannot be reached');
    expect(text).toContain('Case folders on \\\\nas01\\cases: 1 case, all can be reached');
    expect(text).toContain('Case folders on Z:: 1 case, all can be reached');
    expect(text).not.toContain('Example');
  });

  it('with no cases, asks nothing across the bridge', async () => {
    await seedCases([]);
    expect(await checkCaseFolders()).toEqual([]);
    expect(bridge.one).toBe(0);
    expect(bridge.lists).toHaveLength(0);
  });

  it('counts every folder as not known when the answer takes too long', async () => {
    await seedCases(['Y:\\Cases\\One', 'Y:\\Cases\\Two']);
    bridge.answer = () => new Promise(() => {});
    expect(await checkCaseFolders(20)).toEqual([{ location: 'Y:', cases: 2, unreachable: 0, unknown: 2 }]);
  });

  it('says the case folders are not available when the check cannot be made', async () => {
    await seedCases(['Y:\\Cases\\One']);
    bridge.answer = () => Promise.reject(new Error('The check could not be made.'));
    const text = buildSupportText(await gatherSupportFacts(new Date(2026, 10, 27, 14, 5, 0)));
    expect(text).toContain(`Case folders: ${NOT_AVAILABLE}`);
  });
});
