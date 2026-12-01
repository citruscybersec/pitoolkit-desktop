import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { JobScreen } from './JobScreen';
import { serviceCalendarEvents } from './repo';
import { ServiceList } from './ServiceList';
import { ServiceTab } from './ServiceTab';
import './service.css';

export const feature: FeatureModule = {
  id: 'service',
  section: 'service',
  nav: [{ label: 'Service of process', path: '/service', order: 25 }],
  routes: [
    { path: '/service', render: () => createElement(ServiceList) },
    { path: '/service/:jobId', render: (params) => createElement(JobScreen, { key: params.jobId, jobId: params.jobId }) },
  ],
  caseTabs: [{ id: 'service', label: 'Service of process', order: 40, render: ({ record }) => createElement(ServiceTab, { record }) }],
  calendarEvents: serviceCalendarEvents,
};
