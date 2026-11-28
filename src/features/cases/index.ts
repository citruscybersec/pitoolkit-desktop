import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { AddExistingCaseForm } from './AddExistingCaseForm';
import { CaseList } from './CaseList';
import { CaseRedirect, CaseScreen } from './CaseScreen';
import { FilesTab } from './FilesTab';
import { NewCaseForm } from './NewCaseForm';
import { OverviewTab } from './OverviewTab';
import './cases.css';

export const feature: FeatureModule = {
  id: 'cases',
  nav: [{ label: 'Cases', path: '/cases', order: 10 }],
  routes: [
    { path: '/cases', render: () => createElement(CaseList) },
    { path: '/cases/new', render: () => createElement(NewCaseForm) },
    // Before `/cases/:caseId`, which would otherwise take it for a case.
    { path: '/cases/existing', render: () => createElement(AddExistingCaseForm) },
    { path: '/cases/:caseId', render: (params) => createElement(CaseRedirect, { caseId: params.caseId }) },
    {
      path: '/cases/:caseId/:tabId',
      render: (params) => createElement(CaseScreen, { caseId: params.caseId, tabId: params.tabId }),
    },
  ],
  caseTabs: [
    { id: 'overview', label: 'Overview', order: 10, render: ({ record }) => createElement(OverviewTab, { record }) },
    { id: 'files', label: 'Files', order: 20, render: ({ record }) => createElement(FilesTab, { record }) },
  ],
};
