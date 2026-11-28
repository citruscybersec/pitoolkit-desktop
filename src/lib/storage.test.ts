// The case-files watcher, with the setting and the folder check replaced by
// stand-ins and the clock faked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearSessionLogForTests, sessionLogLines } from './log';
import { CHECK_EVERY_MS, createStorageWatcher, SLOW_ANSWER_MS, type StorageState } from './storage';

const SHARE = '\\\\DS220\\Cases';
const OTHER = 'Z:\\Investigations';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

/** A watcher whose folder check waits for the test to answer it. */
function setup(initialFolder: string | null = SHARE) {
  let folder: string | null = initialFolder;
  const asked: { path: string; answer: (reachable: boolean) => void }[] = [];
  const watcher = createStorageWatcher({
    readFolder: async () => folder,
    folderExists: (path) => {
      const answer = deferred<boolean>();
      asked.push({ path, answer: answer.resolve });
      return answer.promise;
    },
  });
  const seen: StorageState['status'][] = [];
  watcher.subscribe(() => seen.push(watcher.getState().status));
  return {
    watcher,
    asked,
    seen,
    setFolder: (next: string | null) => {
      folder = next;
    },
    /** Answers the newest check. */
    answer: async (reachable: boolean) => {
      asked[asked.length - 1].answer(reachable);
      await flush();
    },
  };
}

async function flush() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

const logLines = () => sessionLogLines().filter((line) => line.includes('Case files location'));

beforeEach(() => {
  vi.useFakeTimers();
  clearSessionLogForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the case-files watcher', () => {
  it('starts idle, shows checking for the first check, then the answer', async () => {
    const { watcher, answer } = setup();
    expect(watcher.getState()).toEqual({ status: 'idle', folder: null });
    const result = watcher.refresh();
    await flush();
    expect(watcher.getState()).toEqual({ status: 'checking', folder: SHARE });
    await answer(true);
    expect(await result).toEqual({ status: 'connected', folder: SHARE });
  });

  it('says not set when no folder is chosen, without checking anything', async () => {
    const { watcher, asked } = setup(null);
    expect(await watcher.check()).toEqual({ status: 'unset', folder: null });
    expect(asked).toHaveLength(0);
    const blank = setup('   ');
    expect((await blank.watcher.check()).status).toBe('unset');
  });

  it('turns red when the folder cannot be reached, and green again when it is back', async () => {
    const { watcher, answer } = setup();
    void watcher.refresh();
    await flush();
    await answer(false);
    expect(watcher.getState().status).toBe('disconnected');
    void watcher.check();
    await flush();
    expect(watcher.getState().status).toBe('checking');
    await answer(true);
    expect(watcher.getState().status).toBe('connected');
  });

  it('does not show checking for a background check of a folder it already has an answer for', async () => {
    const { watcher, answer, seen } = setup();
    void watcher.refresh();
    await flush();
    await answer(true);
    seen.length = 0;
    void watcher.refresh();
    await flush();
    expect(watcher.getState().status).toBe('connected');
    await answer(false);
    expect(seen).toEqual(['disconnected']);
  });

  it('never runs two checks at once', async () => {
    const { watcher, asked, answer } = setup();
    void watcher.refresh();
    await flush();
    void watcher.refresh();
    void watcher.refresh();
    await flush();
    expect(asked).toHaveLength(1);
    // A "Try again" during a check runs one more, after it, not alongside it.
    void watcher.check();
    void watcher.check();
    await flush();
    expect(asked).toHaveLength(1);
    await answer(false);
    expect(asked).toHaveLength(2);
    await answer(true);
    expect(asked).toHaveLength(2);
    expect(watcher.getState().status).toBe('connected');
  });

  it('shows not connected after 8 seconds without an answer, and keeps waiting for the real one', async () => {
    const { watcher, asked, answer } = setup();
    const result = watcher.check();
    await flush();
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS - 1);
    expect(watcher.getState().status).toBe('checking');
    await vi.advanceTimersByTimeAsync(1);
    // The caller hears at the limit.
    expect(await result).toEqual({ status: 'disconnected', folder: SHARE });
    // Still one check in flight: another is not started.
    void watcher.refresh();
    await flush();
    expect(asked).toHaveLength(1);
    // A late "reachable" turns it green.
    await answer(true);
    expect(watcher.getState().status).toBe('connected');
  });

  it('a late answer of not reachable after the limit changes nothing more', async () => {
    const { watcher, answer, seen } = setup();
    void watcher.refresh();
    await flush();
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS);
    await answer(false);
    expect(seen).toEqual(['checking', 'disconnected']);
    expect(logLines()).toHaveLength(1);
  });

  it('reads the setting on every check, and checks a newly chosen folder', async () => {
    const { watcher, asked, answer, setFolder } = setup();
    void watcher.refresh();
    await flush();
    await answer(true);
    setFolder(OTHER);
    void watcher.refresh();
    await flush();
    expect(asked[1].path).toBe(OTHER);
    // A new folder has no answer yet: it shows checking, not the old folder's answer.
    expect(watcher.getState()).toEqual({ status: 'checking', folder: OTHER });
    await answer(false);
    expect(watcher.getState()).toEqual({ status: 'disconnected', folder: OTHER });
    setFolder('');
    await watcher.refresh();
    expect(watcher.getState()).toEqual({ status: 'unset', folder: null });
  });

  it('logs changes only, with the drive or share and never the path', async () => {
    const { watcher, answer } = setup('\\\\DS220\\Cases\\Private Clients');
    void watcher.refresh();
    await flush();
    await answer(true);
    // Reachable at start is normal: nothing logged.
    expect(logLines()).toEqual([]);
    for (const reachable of [true, false, false, true, true]) {
      void watcher.refresh();
      await flush();
      await answer(reachable);
    }
    const lines = logLines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Case files location became unreachable');
    expect(lines[1]).toContain('Case files location became reachable');
    for (const line of lines) {
      expect(line).toContain('\\\\DS220\\Cases');
      expect(line).not.toContain('Private Clients');
    }
  });

  it('logs a folder that cannot be reached at start', async () => {
    const { watcher, answer } = setup('Z:\\Cases\\Smith');
    void watcher.refresh();
    await flush();
    await answer(false);
    const lines = logLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Z:');
    expect(lines[0]).not.toContain('Smith');
  });

  it('treats a check that throws as not reachable', async () => {
    const watcher = createStorageWatcher({
      readFolder: async () => SHARE,
      folderExists: async () => {
        throw new Error('boom');
      },
    });
    expect((await watcher.check()).status).toBe('disconnected');
  });

  it('says not set when the setting cannot be read at the first check, and keeps an answer after that', async () => {
    let fail = true;
    const watcher = createStorageWatcher({
      readFolder: async () => {
        if (fail) throw new Error('database locked');
        return SHARE;
      },
      folderExists: async () => true,
    });
    expect((await watcher.check()).status).toBe('unset');
    fail = false;
    expect((await watcher.check()).status).toBe('connected');
    fail = true;
    expect((await watcher.check()).status).toBe('connected');
  });
});

describe('watching', () => {
  it('checks at start, every minute, and on focus', async () => {
    const { TestWindow } = await import('../app/testDom');
    const win = new TestWindow();
    const g = globalThis as Record<string, unknown>;
    const saved = g.window;
    g.window = win;
    try {
      const { watcher, asked, answer } = setup();
      const stop = watcher.start();
      expect(watcher.start()).toBe(stop);
      await flush();
      expect(asked).toHaveLength(1);
      await answer(true);
      await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
      expect(asked).toHaveLength(2);
      await answer(true);
      const { TestEvent } = await import('../app/testDom');
      win.dispatchEvent(new TestEvent('focus'));
      await flush();
      expect(asked).toHaveLength(3);
      await answer(true);
      stop();
      await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 3);
      win.dispatchEvent(new TestEvent('focus'));
      await flush();
      expect(asked).toHaveLength(3);
    } finally {
      g.window = saved;
    }
  });

  it('checks again when the folder setting is saved, even during a check', async () => {
    const { TestWindow } = await import('../app/testDom');
    const { createTestDb } = await import('../test/db');
    const { setDbForTests } = await import('./db');
    const { DEFAULT_PARENT_FOLDER, INVOICE_PREFIX, getSetting, setSetting } = await import('./settings');
    const g = globalThis as Record<string, unknown>;
    const saved = g.window;
    g.window = new TestWindow();
    vi.useRealTimers();
    await createTestDb();
    try {
      await setSetting(DEFAULT_PARENT_FOLDER, SHARE);
      const asked: { path: string; answer: (reachable: boolean) => void }[] = [];
      const watcher = createStorageWatcher({
        readFolder: () => getSetting(DEFAULT_PARENT_FOLDER),
        folderExists: (path) => {
          const answer = deferred<boolean>();
          asked.push({ path, answer: answer.resolve });
          return answer.promise;
        },
      });
      const stop = watcher.start();
      const until = async (count: number) => {
        for (let i = 0; i < 50 && asked.length < count; i += 1) await new Promise((r) => setTimeout(r, 2));
      };
      await until(1);
      expect(asked.map((a) => a.path)).toEqual([SHARE]);
      // Saved while the first check is still waiting: the new folder is checked after it.
      await setSetting(DEFAULT_PARENT_FOLDER, OTHER);
      await setSetting(INVOICE_PREFIX, 'INV-');
      asked[0].answer(true);
      await until(2);
      expect(asked.map((a) => a.path)).toEqual([SHARE, OTHER]);
      asked[1].answer(false);
      await new Promise((r) => setTimeout(r, 5));
      expect(watcher.getState()).toEqual({ status: 'disconnected', folder: OTHER });
      // Another setting does not start a check.
      await setSetting(INVOICE_PREFIX, 'X-');
      await new Promise((r) => setTimeout(r, 5));
      expect(asked).toHaveLength(2);
      stop();
    } finally {
      g.window = saved;
      setDbForTests(null);
    }
  });
});
