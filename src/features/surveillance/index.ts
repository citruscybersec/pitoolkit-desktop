import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { SessionScreen } from './SessionScreen';
import { SurveillanceTab } from './SurveillanceTab';
import './surveillance.css';

export const feature: FeatureModule = {
  id: 'surveillance',
  section: 'surveillance',
  routes: [
    {
      path: '/surveillance/:sessionId',
      render: (params) => createElement(SessionScreen, { sessionId: params.sessionId }),
    },
  ],
  caseTabs: [
    {
      id: 'surveillance',
      label: 'Surveillance',
      order: 50,
      render: ({ record }) => createElement(SurveillanceTab, { record }),
    },
  ],
};
