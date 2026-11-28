import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { SettingsScreen } from './SettingsScreen';
import './settings.css';

// The section switches, for any screen that offers the same choice (the first-start guide).
export { SectionSwitches } from './SectionsSection';

export const feature: FeatureModule = {
  id: 'settings',
  nav: [{ label: 'Settings', path: '/settings', order: 90 }],
  routes: [{ path: '/settings', render: () => createElement(SettingsScreen) }],
};
