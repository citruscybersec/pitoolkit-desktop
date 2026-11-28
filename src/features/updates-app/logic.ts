// The words and small calculations behind the update notice and Settings.
// No calls to the shell or the database: those are in store.ts and repo.ts.

import { formatBytes } from '../../lib/format';
import type { DownloadProgress, UpdateProblem } from '../../lib/updates';

/** Every reason an update can stop: the updater's own, and the app's checks before installing. */
export type InstallProblem = UpdateProblem | 'restore-waiting' | 'busy';

/** What to tell the PI when "Check for updates" could not find out. */
export function checkFailureText(problem: UpdateProblem, message: string): string {
  switch (problem) {
    case 'offline':
      return 'PIToolkit could not get an answer from GitHub, where updates are published. Check that this computer is connected to the internet, then try again.';
    case 'not-published':
      return 'GitHub does not have the file that says what the newest version is. This is normal until a version with in-app updates has been published. Try again later.';
    case 'unreadable':
      return 'The file on GitHub that says what the newest version is could not be read. Try again later. If it keeps happening, tell whoever helps you with PIToolkit.';
    default:
      return `Something went wrong while checking. ${message}`.trim();
  }
}

/** What to tell the PI when an update did not install. PIToolkit itself has not changed in any of these. */
export function installFailureText(problem: InstallProblem, message: string): string {
  switch (problem) {
    case 'offline':
      return 'The download stopped before it finished, so nothing was installed.';
    case 'signature':
      return 'The downloaded update did not pass PIToolkit’s safety check (its signature did not match), so it was not installed.';
    case 'no-key':
      return 'This copy of PIToolkit was built without the key it needs to check update files, so it cannot install updates itself.';
    case 'restore-waiting':
      return 'A restore from a backup is waiting to happen the next time PIToolkit opens. Installing an update now would get in its way, so nothing was installed. Close PIToolkit and open it again to finish the restore, then update.';
    case 'busy':
      return 'PIToolkit is still saving something, so it did not close to install the update. Wait a moment, then try again.';
    case 'install':
      return 'The installer could not be started, or it was cancelled, so nothing was installed.';
    case 'not-published':
    case 'unreadable':
      return 'The update could not be downloaded from GitHub, so nothing was installed.';
    default:
      return `The update was not installed. ${message}`.trim();
  }
}

/** Whether "Try again" can help. It cannot for a build without the key, which never can install. */
export function canRetry(problem: InstallProblem): boolean {
  return problem !== 'no-key';
}

/** "4.1 MB of 9.4 MB", or "4.1 MB" when the size is not known. */
export function progressText({ downloaded, total }: DownloadProgress): string {
  if (total !== null && total > 0) return `${formatBytes(Math.min(downloaded, total))} of ${formatBytes(total)}`;
  return formatBytes(downloaded);
}

/** The share downloaded, 0 to 100, or `null` when the size is not known. */
export function progressPercent({ downloaded, total }: DownloadProgress): number | null {
  if (total === null || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((downloaded / total) * 100)));
}

export type NotesBlock = { kind: 'heading' | 'paragraph' | 'bullet'; text: string };

/**
 * The release notes (one version's section of CHANGELOG.md) as headings,
 * paragraphs and bullets. Anything else is kept as plain text: the notes
 * come from the internet, so nothing in them is read as markup.
 */
export function notesBlocks(markdown: string): NotesBlock[] {
  const blocks: NotesBlock[] = [];
  let last: NotesBlock | null = null;
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      last = null;
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (heading) {
      last = null;
      blocks.push({ kind: 'heading', text: heading[1].trim() });
    } else if (bullet) {
      last = { kind: 'bullet', text: bullet[1].trim() };
      blocks.push(last);
    } else if (last) {
      last.text = `${last.text} ${line.trim()}`;
    } else {
      last = { kind: 'paragraph', text: line.trim() };
      blocks.push(last);
    }
  }
  return blocks;
}
