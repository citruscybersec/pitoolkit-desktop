// Adding a case whose folder already exists (work done before PIToolkit):
// the small rules behind the form. No screens, no database.

import { nowLocalIso } from '../../lib/format';

/** The last part of a folder path: `Z:\Cases\Smith v. Jones\` → `Smith v. Jones`. Empty for a drive or share on its own. */
export function folderNameOf(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, '');
  const name = trimmed.slice(Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/')) + 1);
  // `Z:` and `\\server` are places, not names.
  const isServer = trimmed.startsWith('\\\\') && !trimmed.slice(2).includes('\\');
  return /^[A-Za-z]:$/.test(name) || isServer ? '' : name;
}

/**
 * What to record as the closing time of a case added as already closed: the
 * date the PI gave (at the start of that day), or now when they left it
 * empty. A date after today is refused: a case cannot have closed tomorrow.
 */
export function closedAtForExisting(dateClosed: string, now: Date = new Date()): string {
  if (dateClosed === '') return nowLocalIso(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateClosed)) throw new Error('Enter the date the case was closed, or leave it empty.');
  if (dateClosed > nowLocalIso(now).slice(0, 10)) throw new Error('The date closed cannot be after today.');
  return `${dateClosed}T00:00`;
}
