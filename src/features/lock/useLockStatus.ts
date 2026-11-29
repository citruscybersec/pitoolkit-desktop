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

/**
 * Where protection stands as already read at start-up, or `null`; never
 * reads it. For screens after the password gate (the start-up check), so a
 * build without the password starts exactly as before.
 */
export function useKnownLockStatus(): LockStatus | null {
  return useSyncExternalStore(subscribeToLock, currentLockStatus, currentLockStatus);
}
