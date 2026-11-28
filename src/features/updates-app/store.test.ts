// The steps behind the notice and Settings, with the updater, the restore
// check and the database replaced by stand-ins.

import { beforeEach, describe, expect, it } from 'vitest';

import { clearSessionLogForTests, sessionLogLines } from '../../lib/log';
import { UpdateError, type AvailableUpdate, type DownloadProgress } from '../../lib/updates';
import { createUpdateStore, statusRow, type UpdateDeps, type UpdateState } from './store';

const NEWER: AvailableUpdate = { version: '0.4.0', currentVersion: '0.3.0', notes: '### New\n- Something.' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

interface Calls {
  checks: number;
  downloads: number;
  installs: number;
  holds: number;
  releases: number;
}

function setup(overrides: Partial<UpdateDeps> = {}) {
  const calls: Calls = { checks: 0, downloads: 0, installs: 0, holds: 0, releases: 0 };
  const deps: UpdateDeps = {
    checkAtStart: async () => true,
    check: async () => {
      calls.checks += 1;
      return NEWER;
    },
    download: async (onProgress: (progress: DownloadProgress) => void) => {
      calls.downloads += 1;
      onProgress({ downloaded: 50, total: 100 });
      onProgress({ downloaded: 100, total: 100 });
    },
    install: async () => {
      calls.installs += 1;
    },
    pendingRestore: async () => null,
    holdWrites: async () => {
      calls.holds += 1;
      return true;
    },
    releaseWrites: () => {
      calls.releases += 1;
    },
    ...overrides,
  };
  const store = createUpdateStore(deps);
  const seen: UpdateState[] = [];
  store.subscribe(() => seen.push(store.getState()));
  return { store, calls, seen };
}

beforeEach(() => clearSessionLogForTests());

describe('the check at start', () => {
  it('finds a newer version and shows the row', async () => {
    const { store, calls } = setup();
    await store.startCheck();
    expect(calls.checks).toBe(1);
    expect(store.getState()).toEqual({ phase: 'available', update: NEWER, hidden: false });
    expect(statusRow(store.getState())).toEqual({ label: 'Update available', tone: 'green' });
  });

  it('runs once, however often it is asked', async () => {
    const { store, calls } = setup();
    await Promise.all([store.startCheck(), store.startCheck()]);
    await store.startCheck();
    expect(calls.checks).toBe(1);
  });

  it('says nothing when this is the newest version', async () => {
    const { store } = setup({ check: async () => null });
    await store.startCheck();
    expect(store.getState()).toEqual({ phase: 'current', manual: false });
    expect(statusRow(store.getState())).toBeNull();
  });

  it('is silent when the check fails: no internet, a timeout, a missing or broken file', async () => {
    for (const problem of ['offline', 'not-published', 'unreadable', 'other'] as const) {
      const { store } = setup({
        check: async () => {
          throw new UpdateError(problem, 'failed');
        },
      });
      await store.startCheck();
      expect(store.getState()).toEqual({ phase: 'idle' });
      expect(statusRow(store.getState())).toBeNull();
    }
  });

  it('never contacts the internet when the PI turned it off', async () => {
    const { store, calls } = setup({ checkAtStart: async () => false });
    await store.startCheck();
    expect(calls.checks).toBe(0);
    expect(store.getState()).toEqual({ phase: 'idle' });
    expect(sessionLogLines().some((line) => line.includes('Update check at start is turned off'))).toBe(true);
  });

  it('does not check on a guess when the setting cannot be read', async () => {
    const { store, calls } = setup({
      checkAtStart: async () => {
        throw new Error('database locked');
      },
    });
    await store.startCheck();
    expect(calls.checks).toBe(0);
  });

  it('lets an answer asked for from Settings stand over the quiet one', async () => {
    const quiet = deferred<AvailableUpdate | null>();
    let n = 0;
    const { store } = setup({
      check: () => {
        n += 1;
        return n === 1 ? quiet.promise : Promise.resolve(null);
      },
    });
    const starting = store.startCheck();
    await new Promise((done) => setTimeout(done, 0));
    await store.checkNow();
    quiet.resolve(NEWER);
    await starting;
    expect(store.getState()).toEqual({ phase: 'current', manual: true });
  });
});

describe('"Check for updates" in Settings', () => {
  it('says up to date, a newer version, or why it could not check', async () => {
    const up = setup({ check: async () => null });
    await up.store.checkNow();
    expect(up.store.getState()).toEqual({ phase: 'current', manual: true });
    expect(up.seen[0]).toEqual({ phase: 'checking', manual: true });

    const newer = setup();
    await newer.store.checkNow();
    expect(newer.store.getState()).toMatchObject({ phase: 'available', hidden: false });

    const failed = setup({
      check: async () => {
        throw new UpdateError('offline', 'error sending request');
      },
    });
    await failed.store.checkNow();
    expect(failed.store.getState()).toEqual({ phase: 'check-failed', problem: 'offline', message: 'error sending request' });
  });

  it('does nothing while an update is downloading', async () => {
    const download = deferred<void>();
    const { store, calls } = setup({ download: () => download.promise });
    await store.checkNow();
    const updating = store.updateNow();
    await new Promise((done) => setTimeout(done, 0));
    await store.checkNow();
    expect(calls.checks).toBe(1);
    download.resolve();
    await updating;
  });
});

describe('"Later"', () => {
  it('keeps the row; Settings can show the update again', async () => {
    const { store } = setup();
    await store.startCheck();
    store.later();
    expect(store.getState()).toMatchObject({ phase: 'available', hidden: true });
    expect(statusRow(store.getState())).toEqual({ label: 'Update available', tone: 'green' });
    expect(sessionLogLines().some((line) => line.includes('Update put off'))).toBe(true);
    store.show();
    expect(store.getState()).toMatchObject({ phase: 'available', hidden: false });
  });

  it('does nothing while downloading or when there is no update', async () => {
    const { store, seen } = setup({ check: async () => null });
    await store.startCheck();
    seen.length = 0;
    store.later();
    store.show();
    expect(seen).toEqual([]);
  });
});

describe('the sidebar row', () => {
  it('says each phase in words', () => {
    const progress = (downloaded: number, total: number | null) =>
      statusRow({ phase: 'downloading', update: NEWER, progress: { downloaded, total } });
    expect(statusRow({ phase: 'idle' })).toBeNull();
    expect(statusRow({ phase: 'checking', manual: true })).toBeNull();
    expect(statusRow({ phase: 'current', manual: true })).toBeNull();
    expect(statusRow({ phase: 'check-failed', problem: 'offline', message: '' })).toBeNull();
    expect(statusRow({ phase: 'available', update: NEWER, hidden: true })).toEqual({ label: 'Update available', tone: 'green' });
    expect(progress(40, 100)).toEqual({ label: 'Downloading update… 40%', tone: 'green' });
    expect(progress(40, null)).toEqual({ label: 'Downloading update…', tone: 'green' });
    expect(statusRow({ phase: 'ready', update: NEWER, hidden: true })).toEqual({ label: 'Update downloaded', tone: 'green' });
    expect(statusRow({ phase: 'installing', update: NEWER })).toEqual({ label: 'Installing update…', tone: 'green' });
    expect(
      statusRow({ phase: 'failed', update: NEWER, problem: 'offline', message: '', hidden: false, downloaded: false }),
    ).toEqual({ label: 'Update not installed', tone: 'amber' });
  });
});

describe('"Update now"', () => {
  it('downloads with progress, then waits for the PI before closing to install', async () => {
    const { store, calls, seen } = setup();
    await store.startCheck();
    await store.updateNow();
    expect(seen.filter((s) => s.phase === 'downloading').map((s) => (s.phase === 'downloading' ? s.progress : null))).toEqual([
      { downloaded: 0, total: null },
      { downloaded: 50, total: 100 },
      { downloaded: 100, total: 100 },
    ]);
    expect(store.getState()).toEqual({ phase: 'ready', update: NEWER, hidden: false });
    expect(calls.installs).toBe(0);

    await store.installNow();
    expect(calls.holds).toBe(1);
    expect(calls.installs).toBe(1);
    expect(calls.releases).toBe(0);
    expect(store.getState()).toEqual({ phase: 'installing', update: NEWER });
  });

  it('does not start while a restore is waiting, and says why', async () => {
    const { store, calls } = setup({ pendingRestore: async () => 'D:\\Backups\\pitoolkit-backup.db' });
    await store.startCheck();
    await store.updateNow();
    expect(calls.downloads).toBe(0);
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'restore-waiting', downloaded: false });
  });

  it('checks for a waiting restore again just before installing', async () => {
    let waiting: string | null = null;
    const { store, calls } = setup({ pendingRestore: async () => waiting });
    await store.startCheck();
    await store.updateNow();
    waiting = 'D:\\Backups\\pitoolkit-backup.db';
    await store.installNow();
    expect(calls.installs).toBe(0);
    expect(calls.holds).toBe(0);
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'restore-waiting', downloaded: true });
  });

  it('does not close while something is still being saved', async () => {
    const { store, calls } = setup({ holdWrites: async () => false });
    await store.startCheck();
    await store.updateNow();
    await store.installNow();
    expect(calls.installs).toBe(0);
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'busy', downloaded: true });
  });

  it('stays as it is when the download is cut off or the signature is refused, and can try again', async () => {
    let attempt = 0;
    const { store, calls } = setup({
      download: async () => {
        attempt += 1;
        if (attempt === 1) throw new UpdateError('offline', 'connection reset');
        if (attempt === 2) throw new UpdateError('signature', 'signature verification failed');
      },
    });
    await store.startCheck();
    await store.updateNow();
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'offline', hidden: false, downloaded: false });
    await store.updateNow();
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'signature' });
    await store.updateNow();
    expect(store.getState()).toMatchObject({ phase: 'ready' });
    expect(calls.installs).toBe(0);
  });

  it('lets writes go again when the installer cannot start, and "Try again" does not download again', async () => {
    let attempt = 0;
    const { store, calls } = setup({
      install: async () => {
        attempt += 1;
        if (attempt === 1) throw new UpdateError('install', 'Failed to install package');
      },
    });
    await store.startCheck();
    await store.updateNow();
    await store.installNow();
    expect(calls.releases).toBe(1);
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'install', downloaded: true });
    await store.updateNow();
    expect(calls.downloads).toBe(1);
    expect(attempt).toBe(2);
    expect(store.getState()).toMatchObject({ phase: 'installing' });
  });

  it('cannot install from a build without the key', async () => {
    const { store } = setup({
      download: async () => {
        throw new UpdateError('no-key', 'built without the key');
      },
    });
    await store.startCheck();
    await store.updateNow();
    expect(store.getState()).toMatchObject({ phase: 'failed', problem: 'no-key' });
  });

  it('does nothing without an update', async () => {
    const { store, calls } = setup({ check: async () => null });
    await store.startCheck();
    await store.updateNow();
    await store.installNow();
    expect(calls.downloads + calls.installs).toBe(0);
    expect(store.getState()).toEqual({ phase: 'current', manual: false });
  });
});
