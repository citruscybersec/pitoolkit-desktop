// The one setting this feature keeps: whether to check for updates at start.

import { CHECK_UPDATES_AT_START, getSetting, setSetting } from '../../lib/settings';

/** On unless the PI turned it off. */
export async function getCheckAtStart(): Promise<boolean> {
  return (await getSetting(CHECK_UPDATES_AT_START))?.trim() !== '0';
}

export async function setCheckAtStart(on: boolean): Promise<void> {
  await setSetting(CHECK_UPDATES_AT_START, on ? '1' : '0');
}
