// In-app updates (id `appupdate`; `updates` is the client-updates feature).
//
// It adds no screen of its own. The shell renders `UpdateStatus` in the
// sidebar's status area and calls `startUpdateCheck` once the records are open and the
// "What's new" note has been dealt with; Settings › About renders
// `UpdateSettings`. The calls to the updater are in src/lib/updates.ts.

import type { FeatureModule } from '../../shared/feature';
import { updates } from './store';
import './appupdate.css';

export { CopyText } from './CopyText';
export { UpdateStatus } from './UpdateStatus';
export { UpdateSettings } from './UpdateSettings';

/** The quiet check at start: once, in the background, and only if the PI has not turned it off. Never rejects. */
export function startUpdateCheck(): void {
  void updates.startCheck();
}

export const feature: FeatureModule = { id: 'appupdate' };
