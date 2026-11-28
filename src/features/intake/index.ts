import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { EmailsTab } from './EmailsTab';
import { onCaseFileSaved } from './hook';
import { IntakeScreen } from './IntakeScreen';
import './intake.css';

export const feature: FeatureModule = {
  id: 'intake',
  section: 'emails',
  routes: [{ path: '/intake', render: () => createElement(IntakeScreen) }],
  caseListActions: [{ label: 'New case from email', path: '/intake', order: 10 }],
  caseTabs: [{ id: 'emails', label: 'Emails', order: 25, render: ({ record }) => createElement(EmailsTab, { record }) }],
  onCaseFileSaved,
};
