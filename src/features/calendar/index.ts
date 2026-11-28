import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { CalendarScreen } from './CalendarScreen';
import { listCalendarEvents } from './repo';
import './calendar.css';

export const feature: FeatureModule = {
  id: 'calendar',
  nav: [{ label: 'Calendar', path: '/calendar', order: 30 }],
  routes: [{ path: '/calendar', render: () => createElement(CalendarScreen) }],
  calendarEvents: listCalendarEvents,
};
