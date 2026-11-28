// What the update notice and Settings show, and the steps behind their
// buttons. One store for the whole app, so the notice and Settings always
// agree. The shell calls `startUpdateCheck` once the records are open and the
// "What's new" note has been dealt with.

import { useSyncExternalStore } from 'react';

import { holdWrites, releaseWrites } from '../../lib/db';
import { getPendingRestore } from '../../lib/files';
import { log } from '../../lib/log';
import {
  checkForUpdate,
  downloadUpdate,
  installUpdate,
  UpdateError,
  type AvailableUpdate,
  type DownloadProgress,
  type UpdateProblem,
} from '../../lib/updates';
import type { InstallProblem } from './logic';
import { getCheckAtStart } from './repo';

export type UpdateState =
  | { phase: 'idle' }
  /** `manual`: asked from Settings, so the answer is shown there. */
  | { phase: 'checking'; manual: boolean }
  | { phase: 'current'; manual: boolean }
  | { phase: 'check-failed'; problem: UpdateProblem; message: string }
  /** `hidden`: the PI chose "Later"; it shows again at the next start, or from Settings. */
  | { phase: 'available'; update: AvailableUpdate; hidden: boolean }
  | { phase: 'downloading'; update: AvailableUpdate; progress: DownloadProgress }
  /** Downloaded and its signature checked; waiting for the PI to say "Install and restart". */
  | { phase: 'ready'; update: AvailableUpdate; hidden: boolean }
  /** The installer has been started; on Windows the app is closing. */
  | { phase: 'installing'; update: AvailableUpdate }
  /** `downloaded`: the failure came after the download, so "Try again" installs without downloading again. */
  | { phase: 'failed'; update: AvailableUpdate; problem: InstallProblem; message: string; hidden: boolean; downloaded: boolean };

/** What the store needs from the rest of the app; replaced in tests. */
export interface UpdateDeps {
  checkAtStart(): Promise<boolean>;
  check(): Promise<AvailableUpdate | null>;
  download(onProgress: (progress: DownloadProgress) => void): Promise<void>;
  install(): Promise<void>;
  pendingRestore(): Promise<string | null>;
  holdWrites(): Promise<boolean>;
  releaseWrites(): void;
}

export interface UpdateStore {
  getState(): UpdateState;
  subscribe(listener: () => void): () => void;
  /** The quiet check at start. Runs once; does nothing when the PI turned it off. Never rejects. */
  startCheck(): Promise<void>;
  /** "Check for updates" in Settings. Never rejects. */
  checkNow(): Promise<void>;
  /** "Update now" (and "Try again"): downloads the update, then waits for `installNow`. Never rejects. */
  updateNow(): Promise<void>;
  /** "Install and restart": closes the app and runs the installer. Never rejects. */
  installNow(): Promise<void>;
  /** "Later": hides the notice until the next start. */
  later(): void;
  /** Shows a hidden notice again (from Settings). */
  show(): void;
}

const problemOf = (error: unknown): UpdateProblem => (error instanceof UpdateError ? error.problem : 'other');
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createUpdateStore(deps: UpdateDeps): UpdateStore {
  let state: UpdateState = { phase: 'idle' };
  let started = false;
  const listeners = new Set<() => void>();
  const set = (next: UpdateState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  /** The state now, read afresh after an `await` (TypeScript would keep the narrowing from before it). */
  const current = (): UpdateState => state;
  const busy = () => state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'installing';

  async function startCheck() {
    if (started) return;
    started = true;
    let on: boolean;
    try {
      on = await deps.checkAtStart();
    } catch {
      // The setting could not be read: do not contact the internet on a guess.
      log.warn('Update check at start skipped: the setting could not be read');
      return;
    }
    if (!on) {
      log.info('Update check at start is turned off');
      return;
    }
    if (state.phase !== 'idle') return;
    set({ phase: 'checking', manual: false });
    try {
      const update = await deps.check();
      // Settings may have asked in the meantime; its answer stands.
      const now = current();
      if (now.phase !== 'checking' || now.manual) return;
      set(update ? { phase: 'available', update, hidden: false } : { phase: 'current', manual: false });
    } catch {
      // Silent for the PI: no internet, a timeout or a missing file is not
      // worth a message at start. The updates layer has logged it.
      const now = current();
      if (now.phase === 'checking' && !now.manual) set({ phase: 'idle' });
    }
  }

  async function checkNow() {
    if (busy() && !(state.phase === 'checking' && !state.manual)) return;
    set({ phase: 'checking', manual: true });
    try {
      const update = await deps.check();
      set(update ? { phase: 'available', update, hidden: false } : { phase: 'current', manual: true });
    } catch (error) {
      set({ phase: 'check-failed', problem: problemOf(error), message: messageOf(error) });
    }
  }

  /** Refuses with a reason when an install must not start now; `null` when it may. */
  async function installBlocked(): Promise<{ problem: InstallProblem; message: string } | null> {
    try {
      if ((await deps.pendingRestore()) !== null) {
        log.info('Update not installed: a restore is waiting for the next start');
        return { problem: 'restore-waiting', message: '' };
      }
      return null;
    } catch (error) {
      return { problem: 'other', message: `PIToolkit could not check whether a restore is waiting. ${messageOf(error)}` };
    }
  }

  async function updateNow() {
    if (state.phase === 'failed' && state.downloaded) return installNow();
    if (state.phase !== 'available' && state.phase !== 'failed') return;
    const { update } = state;
    const fail = (problem: InstallProblem, message: string) =>
      set({ phase: 'failed', update, problem, message, hidden: false, downloaded: false });

    set({ phase: 'downloading', update, progress: { downloaded: 0, total: null } });
    const blocked = await installBlocked();
    if (blocked) return fail(blocked.problem, blocked.message);
    try {
      await deps.download((progress) => {
        if (state.phase === 'downloading') set({ phase: 'downloading', update, progress });
      });
    } catch (error) {
      return fail(problemOf(error), messageOf(error));
    }
    set({ phase: 'ready', update, hidden: false });
  }

  async function installNow() {
    if (state.phase !== 'ready' && !(state.phase === 'failed' && state.downloaded)) return;
    const { update } = state;
    const fail = (problem: InstallProblem, message: string) =>
      set({ phase: 'failed', update, problem, message, hidden: false, downloaded: true });

    set({ phase: 'installing', update });
    const blocked = await installBlocked();
    if (blocked) return fail(blocked.problem, blocked.message);
    if (!(await deps.holdWrites())) {
      log.info('Update not installed: a save was still running');
      return fail('busy', '');
    }
    try {
      // On Windows the installer closes the app here, and this does not return.
      await deps.install();
    } catch (error) {
      deps.releaseWrites();
      fail(problemOf(error), messageOf(error));
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    startCheck,
    checkNow,
    updateNow,
    installNow,
    later() {
      if (state.phase === 'available' || state.phase === 'failed' || state.phase === 'ready') {
        log.info('Update put off until the next start', { offered: state.update.version });
        set({ ...state, hidden: true });
      }
    },
    show() {
      if (state.phase === 'available' || state.phase === 'failed' || state.phase === 'ready') set({ ...state, hidden: false });
    },
  };
}

/** The app's one store. */
export const updates: UpdateStore = createUpdateStore({
  checkAtStart: getCheckAtStart,
  check: checkForUpdate,
  download: downloadUpdate,
  install: installUpdate,
  pendingRestore: getPendingRestore,
  holdWrites: () => holdWrites(),
  releaseWrites,
});

/** The current state, kept up to date. */
export function useUpdateState(store: UpdateStore = updates): UpdateState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

/** Whether the notice above the screens has something to show. */
export function noticeVisible(state: UpdateState): boolean {
  switch (state.phase) {
    case 'available':
    case 'ready':
    case 'failed':
      return !state.hidden;
    case 'downloading':
    case 'installing':
      return true;
    default:
      return false;
  }
}
