import { useSyncExternalStore } from 'react';

import { storage, type StorageState, type StorageWatcher } from '../../lib/storage';

/** Whether the case files location can be reached, kept up to date. */
export function useStorageState(watcher: StorageWatcher = storage): StorageState {
  return useSyncExternalStore(watcher.subscribe, watcher.getState, watcher.getState);
}
