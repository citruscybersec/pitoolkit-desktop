import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { TodayScreen } from './TodayScreen';
import './today.css';

// Today supplies no dates of its own; it only reads what every feature supplies.
export const feature: FeatureModule = {
  id: 'today',
  nav: [{ label: 'Today', path: '/today', order: 5 }],
  routes: [{ path: '/today', render: () => createElement(TodayScreen) }],
};
