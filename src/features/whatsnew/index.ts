import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { WhatsNewScreen } from './WhatsNewScreen';
import './whatsnew.css';

// What's new has no sidebar item. Its screen is linked from Settings.
// To show the "what changed" window once after an update, mount the component
// once anywhere in the shell:
//
//   import { WhatsNew } from '../features/whatsnew';
//   ...
//   <WhatsNew />
export const feature: FeatureModule = {
  id: 'whatsnew',
  routes: [{ path: '/whats-new', render: () => createElement(WhatsNewScreen) }],
};

export { WhatsNew } from './WhatsNew';
export type { WhatsNewProps } from './WhatsNew';
