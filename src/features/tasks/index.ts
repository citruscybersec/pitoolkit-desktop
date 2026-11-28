import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { taskCalendarEvents } from './calendar';
import { TasksTab } from './TasksTab';
import './tasks.css';

export const feature: FeatureModule = {
  id: 'tasks',
  caseTabs: [{ id: 'tasks', label: 'Tasks', order: 30, render: ({ record }) => createElement(TasksTab, { record }) }],
  calendarEvents: taskCalendarEvents,
};
