import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { SettingsScreen } from './SettingsScreen';
import './settings.css';

// Choosing and saving where new case folders go, for the sidebar's Case files
// dialog, which offers the same choice as Defaults.
export { pickCaseFolderLocation, saveCaseFolderLocation, type CaseFolderPick } from './repo';

export const feature: FeatureModule = {
  id: 'settings',
  nav: [{ label: 'Settings', path: '/settings', order: 90 }],
  routes: [{ path: '/settings', render: () => createElement(SettingsScreen) }],
};
