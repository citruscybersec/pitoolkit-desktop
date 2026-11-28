// The "Case files" row at the bottom of the sidebar: whether PIToolkit can
// reach the folder new case folders are made in. It adds no screen. The
// shell renders `CaseFilesStatus` once the records are open; the row starts
// the watcher in src/lib/storage.ts, which any screen can ask to `check()`.

import type { FeatureModule } from '../../shared/feature';

export { CaseFilesStatus, caseFilesLabel } from './CaseFilesStatus';
export { useStorageState } from './useStorageState';

export const feature: FeatureModule = { id: 'storage' };
