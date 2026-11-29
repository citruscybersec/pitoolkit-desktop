// The optional password that protects the records on this PC: the screens.
// The contract they use is `src/lib/lock.ts`. It adds no screen of its own:
//  - the shell shows `LockGate` at start-up, before the start-up check, and
//    `useLockNotice` once the records have opened, before the set-up guide;
//  - Settings shows `PasswordSection` after Backup, and `BackupProtectedLine`
//    inside Backup;
//  - the set-up guide offers `ProtectDialog` in its own step;
//  - restoring (datasafety) asks for a protected backup's own password with
//    `ProtectedBackupDialog`, and the damaged-records screen offers the
//    recovery key with `RecoverDamagedRecords`.
// When protection is not available, none of them shows anything.

import type { FeatureModule } from '../../shared/feature';
import './lock.css';

export { LockGate, RecoverDamagedRecords, type GateExtras } from './LockGate';
export { ProtectedBackupDialog, protectedRestoreLine, type OpenedBackup } from './ProtectedBackup';
export { useLockNotice } from './Notice';
export { BackupProtectedLine, PasswordSection } from './PasswordSection';
export { ProtectDialog, type BackUpNow } from './ProtectDialog';
export { useKnownLockStatus, useLockStatus, useRestartCount } from './useLockStatus';
export { WORDS as LOCK_WORDS } from './words';

export const feature: FeatureModule = { id: 'lock' };
