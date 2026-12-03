// Data safety: restoring from a backup, moving to a new computer, and the
// start-up checks that keep an upgrade from harming the records.
//
// Settings renders `AppFolderWarning`, `RestoreControls` and `CaseFoldersSection`; the shell
// renders `StartupCheck` before the app opens the database.

import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { MOVING_GUIDE_PATH } from './CaseFoldersSection';
import { MovingGuide } from './MovingGuide';
import './datasafety.css';

export { AppFolderWarning } from './AppFolderWarning';
export { CaseFoldersSection, MOVING_GUIDE_PATH } from './CaseFoldersSection';
export { GateSupportFile } from './GateSupportFile';
export { RestoreControls, RestoreFromBackup } from './RestoreControls';
export { StartupCheck } from './StartupCheck';

export const feature: FeatureModule = {
  id: 'datasafety',
  routes: [{ path: MOVING_GUIDE_PATH, render: () => createElement(MovingGuide) }],
};
