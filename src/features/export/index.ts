import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { ExportScreen } from './ExportScreen';
import './export.css';

export const feature: FeatureModule = {
  id: 'export',
  section: 'export',
  nav: [{ label: 'Export', path: '/export', order: 80 }],
  routes: [{ path: '/export', render: () => createElement(ExportScreen) }],
};
