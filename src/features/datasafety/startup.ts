// The start-up decision: what to show before the app opens the database.
//
// The checks themselves run in Rust before anything opens the records file
// (`startup_report`, see crates/dbfiles). This decides which screen follows
// from them. For a database already at this version, or a new install, the
// answer is "carry on" and start-up looks exactly as it always has.

import type { RestoreOutcome, StartupReport, UnfinishedRestore } from '../../lib/files';

export type StartupStep =
  /** Open the app as normal. */
  | { kind: 'carry-on' }
  /** A restore was just put in place. */
  | { kind: 'restored'; outcome: Extract<RestoreOutcome, { outcome: 'applied' }>; willUpdate: boolean }
  /**
   * A restore stopped part-way and the records are not in place. The app
   * must not open (it would make a new, empty database): the only ways on
   * are finishing the restore or putting the previous records back.
   */
  | { kind: 'unfinished'; unfinished: UnfinishedRestore; failure: string | null }
  /** A restore was waiting and could not be put in place. */
  | { kind: 'restore-failed'; outcome: Extract<RestoreOutcome, { outcome: 'failed' }>; pending: boolean }
  /** Made by a newer version: nothing may be opened. */
  | { kind: 'newer'; version: number; appVersion: number }
  /** Changed by a different build: the database layer would refuse it. */
  | { kind: 'changed'; version: number }
  /** Not a database this app can read. */
  | { kind: 'unreadable'; message: string }
  /**
   * This version will change how records are stored. `ask` is false straight
   * after a restore, whose backup file is itself the copy from before.
   */
  | { kind: 'older'; version: number; appVersion: number; ask: boolean };

/**
 * The next screen. `restoreSeen` is true once the PI has read the restore
 * message, so the database checks follow it.
 */
export function startupStep(report: StartupReport, restoreSeen: boolean): StartupStep {
  const { status, restore } = report;
  const justRestored = restore?.outcome === 'applied';

  // Before anything else, and whatever has been seen: there is nothing to open.
  if (report.unfinished) {
    return {
      kind: 'unfinished',
      unfinished: report.unfinished,
      failure: restore?.outcome === 'failed' ? restore.message : null,
    };
  }

  if (restore && !restoreSeen) {
    if (restore.outcome === 'applied') {
      return { kind: 'restored', outcome: restore, willUpdate: status.state === 'older' };
    }
    return { kind: 'restore-failed', outcome: restore, pending: report.restorePending };
  }

  switch (status.state) {
    case 'fresh':
    case 'current':
      return { kind: 'carry-on' };
    case 'newer':
      return { kind: 'newer', version: status.version, appVersion: status.appVersion };
    case 'changed':
      return { kind: 'changed', version: status.version };
    case 'unreadable':
      return { kind: 'unreadable', message: status.message };
    case 'older':
      return { kind: 'older', version: status.version, appVersion: status.appVersion, ask: !justRestored };
  }
}

/** "made by an older version; it will be brought up to date", and so on, for a backup's storage version. */
export function versionInWords(version: number, appVersion: number): string {
  if (version === appVersion) return 'Made by this version of PIToolkit.';
  if (version < appVersion) {
    return 'Made by an older version of PIToolkit. It will be brought up to date when PIToolkit opens it.';
  }
  return 'Made by a newer version of PIToolkit.';
}
