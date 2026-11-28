// The first-start guide: your details, where case folders and backups go, and
// which sections you use, the first time the app opens on a new install. It
// adds no screen of its own: the shell asks `useFirstStartGate` whether to
// show `FirstStartGuide` in place of the app, once the records are open and
// before "What's new" and the update check. Settings › About opens it again
// by marking the `FIRST_START` setting open.

import type { FeatureModule } from '../../shared/feature';
import './firststart.css';

export { FirstStartGuide } from './FirstStartGuide';
export { useFirstStartGate, type FirstStartGate } from './gate';

export const feature: FeatureModule = { id: 'firststart' };
