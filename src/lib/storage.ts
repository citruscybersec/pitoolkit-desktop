// Whether PIToolkit can reach the place case files are kept: the folder new
// case folders are made in (the `DEFAULT_PARENT_FOLDER` setting). The
// sidebar shows the answer; a file screen's "Try again" calls `check()`.
//
// One folder only. A case may be kept somewhere else, so file screens check
// their own case's folder as well; they never rely on this.
//
// A check of an offline network drive can take Windows 20 seconds or more to
// answer. After 8 seconds without one, the folder is shown as not connected,
// and the real answer still counts when it comes. Only one check runs at a
// time. No React here: the hook and the sidebar row are in
// src/features/storage.

import { folderExists } from './files';
import { locationOf, log } from './log';
import { DEFAULT_PARENT_FOLDER, getSetting, subscribeToSettingChanges } from './settings';

export type StorageStatus =
  /** Not checked yet: the records are not open. */
  | 'idle'
  /** No folder chosen yet. */
  | 'unset'
  /** The first check, or one the PI asked for, is running. Background checks never show this. */
  | 'checking'
  | 'connected'
  | 'disconnected';

export interface StorageState {
  status: StorageStatus;
  /** The folder watched, when one is chosen. Shown on screen; never logged. */
  folder: string | null;
}

/** What the watcher needs from the rest of the app; replaced in tests. */
export interface StorageDeps {
  /** The watched folder as stored, or `null`. Read afresh on every check. */
  readFolder(): Promise<string | null>;
  folderExists(path: string): Promise<boolean>;
}

export interface StorageWatcher {
  getState(): StorageState;
  subscribe(listener: () => void): () => void;
  /**
   * Checks now, showing "checking…" while it runs (a "Try again"). If a check
   * is already running, one more runs straight after it. Resolves with the
   * state once there is an answer (or after the 8-second limit). Never rejects.
   */
  check(): Promise<StorageState>;
  /** A quiet check, as the timer and window focus make. Skipped while one is running. Never rejects. */
  refresh(): Promise<StorageState>;
  /**
   * Starts watching: a check now, then every 60 seconds while the window is
   * visible, when the window regains focus, and when the folder setting
   * changes. Does nothing if already started. Returns a function that stops it.
   */
  start(): () => void;
}

/** After this long without an answer, the folder is shown as not connected. */
export const SLOW_ANSWER_MS = 8_000;
/** How often the folder is checked while the window is visible. */
export const CHECK_EVERY_MS = 60_000;

const IDLE: StorageState = { status: 'idle', folder: null };

export function createStorageWatcher(deps: StorageDeps): StorageWatcher {
  let state: StorageState = IDLE;
  const listeners = new Set<() => void>();
  /** The last answer logged, so only changes are logged. */
  let logged: 'connected' | 'disconnected' | null = null;
  let stop: (() => void) | null = null;

  const set = (next: StorageState) => {
    if (next.status === state.status && next.folder === state.folder) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  /** Shows an answer for `folder`, and logs it if it changed. */
  function answer(folder: string, reachable: boolean) {
    const status = reachable ? 'connected' : 'disconnected';
    if (status !== logged) {
      // The normal case at start (reachable) is not worth a line.
      if (status === 'disconnected') log.info('Case files location became unreachable', { on: locationOf(folder) });
      else if (logged !== null) log.info('Case files location became reachable', { on: locationOf(folder) });
      logged = status;
    }
    set({ status, folder });
  }

  /** The running check: `early` resolves at the answer or at the 8-second limit, `done` at the real answer. */
  let running: { early: Promise<StorageState>; done: Promise<void> } | null = null;
  let queued: Promise<StorageState> | null = null;

  function begin(showChecking: boolean): Promise<StorageState> {
    let resolveEarly: (value: StorageState) => void = () => undefined;
    const early = new Promise<StorageState>((resolve) => {
      resolveEarly = resolve;
    });
    const done = (async () => {
      try {
        let folder: string;
        try {
          folder = (await deps.readFolder())?.trim() ?? '';
        } catch {
          // The settings could not be read (the database layer has logged it).
          // Keep what is shown; a first check has nothing to show but "not set".
          if (state.status === 'idle' || state.status === 'checking') set({ status: 'unset', folder: null });
          return;
        }
        if (folder === '') {
          logged = null;
          set({ status: 'unset', folder: null });
          return;
        }
        // A folder with no answer yet (the first, or a newly chosen one) shows "checking…" too.
        const fresh = state.status === 'idle' || state.status === 'unset' || state.folder !== folder;
        if (showChecking || fresh) set({ status: 'checking', folder });

        let answered = false;
        const timer = setTimeout(() => {
          if (answered) return;
          answer(folder, false);
          resolveEarly(state);
        }, SLOW_ANSWER_MS);
        const reachable = await deps.folderExists(folder).catch(() => false);
        answered = true;
        clearTimeout(timer);
        answer(folder, reachable);
      } finally {
        running = null;
        resolveEarly(state);
      }
    })();
    running = { early, done };
    return early;
  }

  /**
   * Starts a check unless one is running. With `again`, a check asked for
   * while one runs is made straight after it (once, however many ask).
   */
  function request(showChecking: boolean, again: boolean): Promise<StorageState> {
    if (running === null) return begin(showChecking);
    if (!again) return running.early;
    if (showChecking && state.folder !== null) set({ status: 'checking', folder: state.folder });
    queued ??= running.done.then(() => {
      queued = null;
      return running === null ? begin(false) : running.early;
    });
    return queued;
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    getState: () => state,
    subscribe,
    check: () => request(true, true),
    refresh: () => request(false, false),
    start() {
      if (stop) return stop;
      void request(true, false);
      if (typeof window === 'undefined') {
        stop = () => {
          stop = null;
        };
        return stop;
      }
      const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
      const timer = setInterval(() => {
        if (visible()) void request(false, false);
      }, CHECK_EVERY_MS);
      const onFocus = () => void request(false, false);
      window.addEventListener('focus', onFocus);
      const unsubscribeSetting = subscribeToSettingChanges((key) => {
        if (key === DEFAULT_PARENT_FOLDER) void request(false, true);
      });
      stop = () => {
        clearInterval(timer);
        window.removeEventListener('focus', onFocus);
        unsubscribeSetting();
        stop = null;
      };
      return stop;
    },
  };
}

/** The app's one watcher. */
export const storage: StorageWatcher = createStorageWatcher({
  readFolder: () => getSetting(DEFAULT_PARENT_FOLDER),
  folderExists,
});
