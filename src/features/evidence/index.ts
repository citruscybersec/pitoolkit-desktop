import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { EvidenceScreen } from './EvidenceScreen';
import { EvidenceTab } from './EvidenceTab';
import './evidence.css';

export const feature: FeatureModule = {
  id: 'evidence',
  section: 'evidence',
  routes: [{ path: '/evidence/:evidenceId', render: (params) => createElement(EvidenceScreen, { evidenceId: params.evidenceId }) }],
  caseTabs: [{ id: 'evidence', label: 'Evidence', order: 60, render: ({ record }) => createElement(EvidenceTab, { record }) }],
};
