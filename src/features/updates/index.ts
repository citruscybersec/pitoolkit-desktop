import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { listUpdateDueEvents } from './repo';
import { UpdatesTab } from './UpdatesTab';
import './updates.css';

export const feature: FeatureModule = {
  id: 'updates',
  section: 'updates',
  caseTabs: [{ id: 'updates', label: 'Updates', order: 80, render: ({ record }) => createElement(UpdatesTab, { record }) }],
  calendarEvents: listUpdateDueEvents,
};
