import { useEffect, useSyncExternalStore } from 'react';

import { currentLockStatus, lockState, restartCount, subscribeToLock, type LockStatus } from '../../lib/lock';

/** Where protection stands, or `null` until it has been read. Reads it if nothing has yet. */
export function useLockStatus(): LockStatus | null {
  const status = useSyncExternalStore(subscribeToLock, currentLockStatus, currentLockStatus);
  useEffect(() => {
    if (currentLockStatus() === null) void lockState();
  }, []);
  return status;
}

/** Changes each time preview restarts in memory, so the shell can start again from the beginning. */
export function useRestartCount(): number {
  return useSyncExternalStore(subscribeToLock, restartCount, restartCount);
}
