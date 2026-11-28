// In-app updates: the only way the screens reach the updater.
//
// In the installed app each call goes to the Tauri updater plugin, which asks
// GitHub for `latest.json` (the address is in src-tauri/tauri.conf.json,
// `plugins.updater`), downloads the setup file, checks its signature with the
// public key built into the app, and runs it in passive mode. On Windows the
// installer closes the app and opens the new version.
//
// In a browser there is no updater. A stand-in answers instead, and
// `?simulate=update-…` (see `UPDATE_SIMULATIONS`) shows each state so the
// screens can be reviewed.
//
// Every failure is thrown as an `UpdateError` that says what kind of problem
// it was, and is logged once here, scrubbed. Nothing here shows anything.

import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';

import { insideApp } from './env';
import { errorMessage } from './errors';
import { describeUnknownError, log } from './log';

/** Where the PI can download a setup file by hand. Shown as text; the app does not open web pages. */
export const RELEASES_PAGE = 'https://github.com/citruscybersec/pitoolkit-desktop/releases/latest';

/** How long a check may take before it counts as failed. */
export const CHECK_TIMEOUT_MS = 30_000;
/** How long the download of a setup file may take. */
export const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;

/**
 * False when this build has the placeholder public key (tauri.conf.json
 * still says `PLACEHOLDER-NOT-A-KEY`). Such a build can find an update but
 * can never install one: its signature could not be checked.
 */
export const UPDATE_KEY_IN_PLACE: boolean = __UPDATE_KEY_IN_PLACE__;

/** A newer version that can be installed. */
export interface AvailableUpdate {
  version: string;
  /** The version running now. */
  currentVersion: string;
  /** What changed, as the release notes' text (Markdown from CHANGELOG.md). Empty when there are none. */
  notes: string;
}

export interface DownloadProgress {
  downloaded: number;
  /** The size of the download, when the server said. */
  total: number | null;
}

/** What kind of problem stopped a check, a download or an install. */
export type UpdateProblem =
  /** No answer: no internet, GitHub could not be reached, or it took too long. */
  | 'offline'
  /** GitHub answered, but has no update information (none published yet, or a 404). */
  | 'not-published'
  /** The update information is there but could not be read. */
  | 'unreadable'
  /** The download did not pass the signature check. */
  | 'signature'
  /** This build has the placeholder key, so it cannot check signatures. */
  | 'no-key'
  /** The installer could not be started, or was cancelled. */
  | 'install'
  /** Anything else. */
  | 'other';

export class UpdateError extends Error {
  readonly problem: UpdateProblem;
  constructor(problem: UpdateProblem, message: string) {
    super(message);
    this.name = 'UpdateError';
    this.problem = problem;
  }
}

/**
 * Sorts the updater's error text (the Rust error's message) into a kind of
 * problem. The wording comes from tauri-plugin-updater's `Error`.
 */
export function classifyUpdateError(error: unknown, during: 'check' | 'download' | 'install'): UpdateProblem {
  if (error instanceof UpdateError) return error.problem;
  const text = errorMessage(error);
  if (/could not fetch a valid release json/i.test(text)) return 'not-published';
  if (/signature|minisign|signed version|public key|pubkey|invalid (symbol|byte|padding|last symbol|length)|base64/i.test(text)) return 'signature';
  if (/error sending request|error decoding response body|timed out|timeout|dns|connect|network|tcp|tls|certificate|reset|closed|broken pipe|request or response body error/i.test(text)) return 'offline';
  if (/platform .* was not found|json|missing field|unknown variant|invalid type|expected .* at line|line \d+ column|unexpected character|semver|version/i.test(text)) return 'unreadable';
  if (during === 'install' || /install|installer|cancel|authentication/i.test(text)) return 'install';
  return 'other';
}

function toUpdateError(error: unknown, during: 'check' | 'download' | 'install'): UpdateError {
  if (error instanceof UpdateError) return error;
  return new UpdateError(classifyUpdateError(error, during), errorMessage(error));
}

/** The update found by the last check, kept for downloading and installing. */
let found: Update | null = null;

/**
 * Asks whether a newer version has been published. Resolves to the update,
 * or `null` when this is the newest version. Throws an `UpdateError`.
 */
export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  try {
    const update = insideApp ? await checkInApp() : await preview.check();
    log.info('Update check', {
      result: update ? 'newer version' : 'up to date',
      version: __APP_VERSION__,
      offered: update?.version,
      canInstall: update ? !insideApp || UPDATE_KEY_IN_PLACE : undefined,
    });
    if (update && insideApp && !UPDATE_KEY_IN_PLACE) {
      log.warn('A newer version was found, but this build has no update signing key, so it cannot install it');
    }
    return update;
  } catch (error) {
    const failure = toUpdateError(error, 'check');
    log.warn('Update check failed', { problem: failure.problem, error: describeUnknownError(error) });
    throw failure;
  }
}

async function checkInApp(): Promise<AvailableUpdate | null> {
  const update = await check({ timeout: CHECK_TIMEOUT_MS });
  if (found && found !== update) void found.close().catch(() => undefined);
  found = update;
  if (!update) return null;
  return { version: update.version, currentVersion: update.currentVersion, notes: update.body?.trim() ?? '' };
}

/**
 * Downloads the update found by the last check and checks its signature.
 * Nothing is installed yet. Throws an `UpdateError`.
 */
export async function downloadUpdate(onProgress: (progress: DownloadProgress) => void): Promise<void> {
  try {
    if (insideApp) {
      if (!UPDATE_KEY_IN_PLACE) {
        throw new UpdateError(
          'no-key',
          'This copy of PIToolkit was built without the key that update files are checked with, so it cannot install updates itself.',
        );
      }
      if (!found) throw new UpdateError('other', 'There is no update to download. Check for updates again.');
      let downloaded = 0;
      let total: number | null = null;
      await found.download(
        (event) => {
          if (event.event === 'Started') total = event.data.contentLength ?? null;
          if (event.event === 'Progress') downloaded += event.data.chunkLength;
          onProgress({ downloaded, total });
        },
        { timeout: DOWNLOAD_TIMEOUT_MS },
      );
    } else {
      await preview.download(onProgress);
    }
    log.info('Update downloaded and its signature checked');
  } catch (error) {
    const failure = toUpdateError(error, 'download');
    log.warn('Update download failed', { problem: failure.problem, error: describeUnknownError(error) });
    throw failure;
  }
}

/**
 * Runs the installer for the downloaded update. On Windows the installer
 * closes the app, so this does not return; elsewhere the app is restarted.
 * Throws an `UpdateError` if the installer could not be started.
 */
export async function installUpdate(): Promise<void> {
  try {
    if (!insideApp) return await preview.install();
    if (!found) throw new UpdateError('other', 'There is no downloaded update to install. Check for updates again.');
    log.info('Update installer starting; PIToolkit will close', { from: __APP_VERSION__, to: found.version });
    // Give the log line a moment to reach the file before the app closes.
    await new Promise((done) => setTimeout(done, 300));
    await found.install();
    // Only reached where the installer does not close the app (not Windows).
    await relaunch();
  } catch (error) {
    const failure = toUpdateError(error, 'install');
    log.warn('Update install failed', { problem: failure.problem, error: describeUnknownError(error) });
    throw failure;
  }
}

// ---------------------------------------------------------------------------
// Preview: a stand-in for the updater.

/** The states preview can show with `?simulate=<name>`. */
export const UPDATE_SIMULATIONS = [
  'update-current',
  'update-available',
  'update-downloading',
  'update-failed',
  'update-check-failed',
  'update-no-key',
] as const;
export type UpdateSimulation = (typeof UPDATE_SIMULATIONS)[number];

/** The update state preview was asked to show, or `null`. Always `null` inside the app. */
export function updateSimulation(): UpdateSimulation | null {
  if (insideApp || typeof window === 'undefined') return null;
  const asked = new URLSearchParams(window.location.search).get('simulate');
  return (UPDATE_SIMULATIONS as readonly string[]).includes(asked ?? '') ? (asked as UpdateSimulation) : null;
}

const PREVIEW_NOTES = `### New

- An example of what the next version adds. In the installed app this is the new version's section of the changelog.
- A second example, so the list can be seen.

### Fixed

- An example of something fixed.`;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const preview = {
  async check(): Promise<AvailableUpdate | null> {
    await wait(400);
    const simulation = updateSimulation();
    if (simulation === null) {
      throw new UpdateError(
        'other',
        'Preview mode has no updater. In the installed app this asks GitHub for the newest version. Add ?simulate=update-available to the address to see an update.',
      );
    }
    if (simulation === 'update-current') return null;
    if (simulation === 'update-check-failed') {
      throw new UpdateError('offline', 'Simulated: error sending request for url (no internet connection).');
    }
    return { version: '9.9.0', currentVersion: __APP_VERSION__, notes: PREVIEW_NOTES };
  },

  async download(onProgress: (progress: DownloadProgress) => void): Promise<void> {
    const simulation = updateSimulation();
    if (simulation === 'update-no-key') {
      throw new UpdateError(
        'no-key',
        'Simulated: this copy of PIToolkit was built without the key that update files are checked with.',
      );
    }
    const total = 9_400_000;
    const stopAt = simulation === 'update-downloading' ? 0.4 : simulation === 'update-failed' ? 0.6 : 1;
    for (let step = 1; step <= 20; step += 1) {
      await wait(120);
      onProgress({ downloaded: Math.round((total * Math.min(step / 20, stopAt))), total });
      if (step / 20 >= stopAt) break;
    }
    if (simulation === 'update-downloading') await new Promise<never>(() => undefined);
    if (simulation === 'update-failed') {
      throw new UpdateError('offline', 'Simulated: the connection was reset part-way through the download.');
    }
  },

  async install(): Promise<void> {
    // Preview cannot install anything; the screens show the "closing" state.
    await wait(200);
  },
};
