import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { SettingsScreen } from './SettingsScreen';
import './settings.css';

export const feature: FeatureModule = {
  id: 'settings',
  nav: [{ label: 'Settings', path: '/settings', order: 90 }],
  routes: [{ path: '/settings', render: () => createElement(SettingsScreen) }],
};
