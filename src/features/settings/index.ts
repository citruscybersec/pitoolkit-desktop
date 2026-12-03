import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { LicencesScreen } from './LicencesScreen';
import { SettingsScreen } from './SettingsScreen';
import './settings.css';

// Parts of Settings for any screen that offers the same choices (the
// first-start guide, and the sidebar's Case files dialog): the section
// switches, the business details form, the two folder rows, and the
// choosing and saving behind them.
export { SectionSwitches } from './SectionsSection';
export { BusinessFields, useBusinessForm, type BusinessForm } from './BusinessForm';
export { BackupFolderRow, CaseFolderLocationRow } from './FolderRows';
export { runBackup } from './backup';
export { optionalHourlyRateProblem } from './values';
export { STORAGE, storagePath, STORAGE_PARTS, type StoragePart } from './storageWords';
export {
  loadBackupSettings,
  loadBusiness,
  loadDefaults,
  loadHourlyRate,
  pickCaseFolderLocation,
  saveCaseFolderLocation,
  saveHourlyRate,
  ValidationError,
  type CaseFolderPick,
} from './repo';

export const feature: FeatureModule = {
  id: 'settings',
  nav: [{ label: 'Settings', path: '/settings', order: 90 }],
  routes: [
    { path: '/settings', render: () => createElement(SettingsScreen) },
    { path: '/settings/licences', render: () => createElement(LicencesScreen) },
  ],
};
