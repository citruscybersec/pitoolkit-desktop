// The optional password that protects the records on this PC: the only way
// the screens reach it.
//
// Inside the installed app each call goes to the shell. In a browser (preview
// and tests) everything is simulated in memory, so the screens can be seen
// and judged without the app.
//
// If the shell does not answer `lock_state` (a build without password
// protection), protection is "not available": the screens for it are not
// shown and start-up is exactly as it was before. No answer is never taken
// to mean "unlocked".
//
// Secrets: nothing typed as a password and no part of a recovery key is ever
// logged, put in an error message, put in the address, or stored by the
// browser. Only fixed words are logged ("unlocked", "wrong password").

import { invoke } from '@tauri-apps/api/core';

import { insideApp, isTest } from './env';
import { errorMessage } from './errors';
import { addPreviewKeptDatabase, previewSimulation, restartApp, type DatabaseInfo } from './files';
import { log } from './log';

// ---------------------------------------------------------------------------
// The contract.

/** The fewest characters a password may have. There is no other rule. */
export const MIN_PASSWORD_LENGTH = 10;

/** The state of the key file kept beside the records. */
export type KeyFileState = 'ok' | 'missing' | 'damaged' | 'newer';

export type LockStatus =
  /** The shell does not answer: this build has no password protection. */
  | { state: 'not-available' }
  | {
      /**
       * `missing`: a password was set, but the records file is not where
       * PIToolkit keeps it; nothing is opened. `damaged`: the password (or
       * recovery key) was right, but the records file is damaged; nothing
       * is opened, and a backup restored now keeps the password.
       */
      state: 'off' | 'locked' | 'unlocked' | 'missing' | 'damaged';
      /** The recovery key's ID, `F35F-A2ED-BC3B-8D60`, when protection is on. */
      keyId?: string;
      /** When protection is on. */
      keyFile?: KeyFileState;
      /**
       * While locked: what is locked is a protected backup waiting to be
       * restored onto records that are not protected. While missing: a
       * protected backup chosen on a PC whose records file is not there (and
       * that had no password) did not go in at the restart and is still
       * waiting; there are no protected records to look for.
       */
      restoreWaiting?: boolean;
      /**
       * With `restoreWaiting`: the password it waits for is the new one the
       * PI chose when they opened the backup with its recovery key, not the
       * password the backup was made with.
       */
      restoreNewPassword?: boolean;
      /** While missing: a copy PIToolkit made of the records while changing the password is waiting in its folder. */
      copyWaiting?: boolean;
      /**
       * At this start (the restart after the change): protection was turned
       * on or off, PIToolkit started again with no records (`started-again`:
       * the locked records were set aside; `-own`: the PI's own records,
       * which were not protected; `-missing`: the records file was not
       * there, so only its key file; `-copy`: the key file and the copy of
       * the records a change to the password had made; `-copy-waiting`: the
       * same, but the copy could not take the set-aside name), or a turn-on, a
       * turn-off or a protected restore did not happen.
       */
      justSwitched?: JustSwitched;
    };

export type JustSwitched =
  | 'on'
  | 'off'
  | 'started-again'
  | 'started-again-own'
  | 'started-again-missing'
  | 'started-again-copy'
  | 'started-again-copy-waiting'
  | 'on-undone'
  | 'restore-undone'
  | 'off-undone';
const JUST_SWITCHED: readonly string[] = [
  'on',
  'off',
  'started-again',
  'started-again-own',
  'started-again-missing',
  'started-again-copy',
  'started-again-copy-waiting',
  'on-undone',
  'restore-undone',
  'off-undone',
];

/** The recovery key, as it is shown once and printed. */
export interface RecoveryKey {
  /** 16 groups of 4 characters, 0–9 and A–F. */
  groups: string[];
  /** As the key file writes it, four groups: `F35F-A2ED-BC3B-8D60`. Shown in full. */
  keyId: string;
  /** `YYYY-MM-DD`, the day it was made. */
  date: string;
}

export type PasswordProblem = 'too-short';
export type LockResult<Problem extends string> = { ok: true } | { ok: false; problem: Problem };

/** A password's problem, or `null`. Checked as the PI types, and again by the shell. */
export function passwordProblem(password: string): PasswordProblem | null {
  return [...password].length < MIN_PASSWORD_LENGTH ? 'too-short' : null;
}

/**
 * Where protection stands. Never rejects: no answer, or an answer that cannot
 * be read, is `not-available`.
 */
export async function lockState(): Promise<LockStatus> {
  let status: LockStatus;
  try {
    status = insideApp ? readStatus(await withTimeout(invoke<unknown>('lock_state'), STATE_WAIT_MS)) : preview.state();
  } catch {
    status = { state: 'not-available' };
  }
  remember(status);
  log.info('Password protection checked', {
    state: status.state,
    keyFile: status.state === 'not-available' ? undefined : status.keyFile,
    justSwitched: status.state === 'not-available' ? undefined : status.justSwitched,
  });
  return status;
}

/**
 * Opens the records with the password. `wrong-password` also covers a damaged
 * key file: no more is known. `records-damaged`: the password is right, but
 * the records file is damaged; it was not opened. `records-missing`: the
 * records file went (or was emptied) after start-up; nothing was opened,
 * made or set aside, and `lockState` now answers `missing`.
 */
export function unlock(password: string): Promise<LockResult<'wrong-password' | 'records-damaged' | 'records-missing'>> {
  return run('unlock', [password], ['wrong-password', 'records-damaged', 'records-missing'], () =>
    insideApp ? invoke('unlock_records', { password }) : preview.unlock(password),
  );
}

/**
 * Opens the records with the recovery key (64 characters, 0–9 and A–F) and
 * sets a new password. Also from the damaged-records screen, for protected
 * records whose key file has vanished: the shell tries the key on the records.
 * `not-for-these-or-damaged`: the key did not open the records, and with
 * their key file damaged or gone it cannot be told whether the key is for
 * other records or the records file is damaged. `records-missing` as for `unlock`.
 */
export function unlockWithRecoveryKey(
  recoveryKey: string,
  newPassword: string,
): Promise<
  LockResult<
    'not-a-recovery-key' | 'not-for-these-records' | 'not-for-these-or-damaged' | 'password-too-short' | 'records-damaged' | 'records-missing'
  >
> {
  return run(
    'unlockWithRecoveryKey',
    [recoveryKey, newPassword],
    ['not-a-recovery-key', 'not-for-these-records', 'not-for-these-or-damaged', 'password-too-short', 'records-damaged', 'records-missing'],
    () =>
    insideApp
      ? invoke('unlock_with_recovery_key', { recoveryKey, newPassword })
      : preview.unlockWithRecoveryKey(recoveryKey, newPassword),
  );
}

/** Tries the start-up again, by restarting: PIToolkit looks for the records afresh. */
export async function tryAgainByRestarting(): Promise<void> {
  await restartToSwitch();
}

/** Makes the recovery key for a new password. Nothing on disk changes yet. */
export async function startProtecting(password: string): Promise<LockResult<'password-too-short'> & { key?: RecoveryKey }> {
  try {
    const answer = insideApp ? await invoke<unknown>('start_protecting', { password }) : await preview.startProtecting(password);
    const result = readResult(answer, ['password-too-short']);
    if (!result.ok) {
      log.info('Starting protection refused', { problem: result.problem });
      return result;
    }
    const key = readKey((answer as { key?: unknown }).key);
    log.info('Recovery key made; nothing changed yet');
    return { ok: true, key };
  } catch (error) {
    throw failure('startProtecting', error, [password]);
  }
}

/**
 * The PI typed back the last two groups: protects the records. On `ok` the
 * protected copy is ready and the app must restart (`restartToSwitch`) to put
 * it in place. On a failure the records are as they were.
 */
export function finishProtecting(lastTwoGroups: string): Promise<LockResult<'groups-do-not-match'>> {
  return run('finishProtecting', [lastTwoGroups], ['groups-do-not-match'], () =>
    insideApp ? invoke('finish_protecting', { lastTwoGroups }) : preview.finishProtecting(lastTwoGroups),
  );
}

/** Forgets a recovery key made by `startProtecting`. Nothing on disk had changed. */
export async function cancelProtecting(): Promise<void> {
  try {
    if (insideApp) await invoke('cancel_protecting');
    else preview.cancelProtecting();
    log.info('Turning on protection cancelled');
  } catch (error) {
    throw failure('cancelProtecting', error, []);
  }
}

export function changePassword(oldPassword: string, newPassword: string): Promise<LockResult<'wrong-password' | 'password-too-short'>> {
  return run('changePassword', [oldPassword, newPassword], ['wrong-password', 'password-too-short'], () =>
    insideApp ? invoke('change_password', { oldPassword, newPassword }) : preview.changePassword(oldPassword, newPassword),
  );
}

/** The recovery key again, for a lost sheet. Asks for the password. */
export async function showRecoveryKey(password: string): Promise<LockResult<'wrong-password'> & { key?: RecoveryKey }> {
  try {
    const answer = insideApp ? await invoke<unknown>('show_recovery_key', { password }) : await preview.showRecoveryKey(password);
    const result = readResult(answer, ['wrong-password']);
    if (!result.ok) {
      log.info('Showing the recovery key refused', { problem: result.problem });
      return result;
    }
    log.info('Recovery key shown again');
    return { ok: true, key: readKey((answer as { key?: unknown }).key) };
  } catch (error) {
    throw failure('showRecoveryKey', error, [password]);
  }
}

/** Makes an unprotected copy ready. On `ok` the app must restart (`restartToSwitch`) to put it in place. */
export function stopProtecting(password: string): Promise<LockResult<'wrong-password'>> {
  return run('stopProtecting', [password], ['wrong-password'], () =>
    insideApp ? invoke('stop_protecting', { password }) : preview.stopProtecting(password),
  );
}

/** What is kept on this PC unprotected while the password is on. */
export interface UnprotectedCopies {
  /** The copy kept when the password was turned on is still there; "Delete it" deletes it. */
  kept: boolean;
  /** Its file name, which the delete dialog shows. */
  fileName?: string;
  /** How many other kept copies (kept by a restore, or set aside) are not protected. PIToolkit never deletes these. */
  others: number;
}

/** Whether the unprotected copy from before protection was turned on is still kept, and what else is unprotected. */
export async function unprotectedCopy(): Promise<UnprotectedCopies> {
  try {
    const answer = insideApp ? await invoke<unknown>('unprotected_copy') : preview.unprotectedCopy();
    const { kept, fileName, others } = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
    return {
      kept: kept === true,
      fileName: typeof fileName === 'string' && /^pitoolkit-before-encryption-[0-9-]+\.db$/.test(fileName) ? fileName : undefined,
      others: typeof others === 'number' && Number.isInteger(others) && others >= 0 ? others : 0,
    };
  } catch (error) {
    throw failure('unprotectedCopy', error, []);
  }
}

/**
 * Deletes the unprotected copy kept when the password was turned on, and
 * nothing else. The shell refuses (`records-not-open`) until
 * the protected records have opened, so a copy is never deleted before the
 * protected records are known to be good.
 */
export async function deleteUnprotectedCopy(): Promise<LockResult<'records-not-open'>> {
  const result = await run('deleteUnprotectedCopy', [], ['records-not-open'], () =>
    insideApp ? invoke('delete_unprotected_copy') : preview.deleteUnprotectedCopy(),
  );
  notify();
  return result;
}

/**
 * Both the password and the recovery key are lost: sets the locked records
 * and their key file aside as kept files (nothing is deleted), so PIToolkit
 * can restart with no records and no password. On `ok` the app must restart
 * (`restartToSwitch`). On a failure nothing was changed.
 */
export function startAgain(): Promise<LockResult<never>> {
  return run('startAgain', [], [], () => (insideApp ? invoke('start_again_without_records') : preview.startAgain()));
}

/**
 * "Back up now" while protected: writes the records' key file beside the
 * backup about to be made at `path` (`<path>.key`), so the password opens
 * the backup on another PC. Answers `false`, writing nothing, when the
 * records are not protected, and always in preview.
 */
export async function writeBackupKeyFile(path: string): Promise<boolean> {
  if (!insideApp) return false;
  try {
    const written = (await invoke<unknown>('write_backup_key_file', { path })) === true;
    if (written) log.info('Key file written beside a backup');
    return written;
  } catch (error) {
    throw failure('writeBackupKeyFile', error, []);
  }
}

/** Removes the key file written for a backup that then could not be made. Never throws. */
export async function removeBackupKeyFile(path: string): Promise<void> {
  if (!insideApp) return;
  try {
    await invoke('remove_backup_key_file', { path });
  } catch {
    log.warn('A backup key file could not be removed');
  }
}

// ---------------------------------------------------------------------------
// Restoring a protected backup.

/** Whether a backup needs its own password: `key` when it is protected and the records' own key does not open it. */
export type BackupNeeds = { needs: 'nothing' } | { needs: 'key'; keyFile: KeyFileState };

/**
 * Before a backup is checked: whether restoring it needs the password it was
 * made with (its key file is beside it, `keyFile: 'ok'`) or its recovery key
 * (the key file is missing, damaged or from a newer version). Only reads.
 */
export async function backupNeedsKey(path: string): Promise<BackupNeeds> {
  try {
    const answer = insideApp ? await invoke<unknown>('backup_needs_key', { path }) : preview.backupNeedsKey();
    const { needs, keyFile } = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
    if (needs === 'nothing') return { needs: 'nothing' };
    if (needs === 'key' && typeof keyFile === 'string' && KEY_FILE_STATES.includes(keyFile)) {
      return { needs: 'key', keyFile: keyFile as KeyFileState };
    }
    throw new Error('PIToolkit gave an answer this screen does not understand. Close PIToolkit and open it again.');
  } catch (error) {
    throw failure('backupNeedsKey', error, []);
  }
}

/** The answer typed for a protected backup. `newPassword` with the recovery key only when this PC's records are not protected. */
export type BackupAnswer = { password: string } | { recoveryKey: string; newPassword?: string };

export type BackupProblem = 'wrong-password' | 'not-a-recovery-key' | 'not-for-this-backup' | 'password-too-short';

/**
 * Opens a protected backup with its password or recovery key and checks it,
 * changing nothing. On `ok`, `info` says what it holds, and the shell holds
 * the backup's key for `stageProtectedBackup`.
 */
export async function openProtectedBackup(
  path: string,
  answer: BackupAnswer,
): Promise<LockResult<BackupProblem> & { info?: DatabaseInfo }> {
  const secrets = 'password' in answer ? [answer.password] : [answer.recoveryKey, answer.newPassword ?? ''];
  let reply: unknown;
  try {
    reply = insideApp
      ? await invoke<unknown>('open_protected_backup', {
          path,
          password: 'password' in answer ? answer.password : null,
          recoveryKey: 'recoveryKey' in answer ? answer.recoveryKey : null,
          newPassword: 'recoveryKey' in answer ? (answer.newPassword ?? null) : null,
        })
      : await preview.openProtectedBackup(path, answer);
  } catch (error) {
    throw failure('openProtectedBackup', error, secrets);
  }
  const result = readResult(reply, ['wrong-password', 'not-a-recovery-key', 'not-for-this-backup', 'password-too-short'] as const);
  log.info('Password step', { operation: 'openProtectedBackup', outcome: result.ok ? 'ok' : result.problem });
  if (!result.ok) return result;
  const info = (reply as { info?: unknown }).info;
  if (typeof info !== 'object' || info === null || typeof (info as { path?: unknown }).path !== 'string') {
    throw new Error('PIToolkit gave an answer this screen does not understand. Close PIToolkit and open it again.');
  }
  return { ok: true, info: info as DatabaseInfo };
}

/**
 * Makes the protected backup opened by `openProtectedBackup` ready to
 * restore at the next start; then the app restarts. Onto unprotected records
 * the records become protected by the backup's password (or the one chosen
 * with its recovery key); onto protected ones they keep their own.
 */
export async function stageProtectedBackup(path: string): Promise<DatabaseInfo> {
  try {
    const info = insideApp ? await invoke<DatabaseInfo>('stage_protected_backup', { path }) : await preview.stageProtectedBackup(path);
    log.info('Protected backup staged for the next start', { schemaVersion: info.schemaVersion, cases: info.cases });
    return info;
  } catch (error) {
    throw failure('stageProtectedBackup', error, []);
  }
}

/** Forgets a protected backup opened for a restore that was not made. Never throws. */
export async function forgetProtectedBackup(): Promise<void> {
  try {
    if (insideApp) await invoke('forget_protected_backup');
  } catch {
    log.warn('A protected backup could not be forgotten');
  }
}

/**
 * Restarts the app to finish turning protection on or off. Inside the app it
 * closes and opens again; in preview the screens start again from the
 * beginning, with what is in memory.
 */
export async function restartToSwitch(): Promise<void> {
  if (insideApp) {
    await restartApp();
    return;
  }
  log.info('Restart requested');
  preview.restart();
  status = null;
  restarts += 1;
  notify();
}

// ---------------------------------------------------------------------------
// The status for the screens: read once at start-up and after each change.

let status: LockStatus | null = null;
let restarts = 0;
const listeners = new Set<() => void>();

function remember(next: LockStatus) {
  status = next;
  notify();
}

function notify() {
  for (const listener of listeners) listener();
}

/** The last status read, or `null` before the first read. */
export function currentLockStatus(): LockStatus | null {
  return status;
}

/** How many times preview has restarted. The shell starts again when it changes. */
export function restartCount(): number {
  return restarts;
}

/** Called whenever the status or the restart count may have changed. Returns the unsubscribe. */
export function subscribeToLock(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tests only: forget the status, and reset preview to how it starts. */
export function resetLockForTests(): void {
  status = null;
  restarts = 0;
  preview.reset();
}

// ---------------------------------------------------------------------------
// Reading the shell's answers.

/** How long `lock_state` may take before protection counts as not available. */
const STATE_WAIT_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const KEY_FILE_STATES: readonly string[] = ['ok', 'missing', 'damaged', 'newer'];
/** A key ID as the key file writes it: four groups of four. */
const KEY_ID = /^[0-9A-F]{4}(?:-[0-9A-F]{4}){3}$/;

/** The shell's answer to `lock_state`. Anything else is thrown, and so read as not available. */
export function readStatus(answer: unknown): LockStatus {
  if (typeof answer !== 'object' || answer === null) throw new Error('unreadable');
  const { state, keyId, keyFile, justSwitched, restoreWaiting, restoreNewPassword, copyWaiting } = answer as Record<string, unknown>;
  if (state !== 'off' && state !== 'locked' && state !== 'unlocked' && state !== 'missing' && state !== 'damaged') {
    throw new Error('unreadable');
  }
  return {
    state,
    keyId: typeof keyId === 'string' && KEY_ID.test(keyId) ? keyId : undefined,
    keyFile: typeof keyFile === 'string' && KEY_FILE_STATES.includes(keyFile) ? (keyFile as KeyFileState) : state === 'off' ? undefined : 'ok',
    justSwitched: typeof justSwitched === 'string' && JUST_SWITCHED.includes(justSwitched) ? (justSwitched as JustSwitched) : undefined,
    restoreWaiting: restoreWaiting === true ? true : undefined,
    restoreNewPassword: restoreWaiting === true && restoreNewPassword === true ? true : undefined,
    copyWaiting: state === 'missing' && copyWaiting === true ? true : undefined,
  };
}

function readResult<Problem extends string>(answer: unknown, problems: readonly Problem[]): LockResult<Problem> {
  if (typeof answer === 'object' && answer !== null) {
    const { ok, problem } = answer as { ok?: unknown; problem?: unknown };
    if (ok === true) return { ok: true };
    if (ok === false && typeof problem === 'string' && (problems as readonly string[]).includes(problem)) {
      return { ok: false, problem: problem as Problem };
    }
  }
  throw new Error('PIToolkit gave an answer this screen does not understand. Close PIToolkit and open it again.');
}

function readKey(key: unknown): RecoveryKey {
  const { groups, keyId, date } = (key ?? {}) as Record<string, unknown>;
  if (
    Array.isArray(groups) &&
    groups.length === 16 &&
    groups.every((group) => typeof group === 'string' && /^[0-9A-F]{4}$/.test(group)) &&
    typeof keyId === 'string' &&
    KEY_ID.test(keyId) &&
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date)
  ) {
    return { groups: [...(groups as string[])], keyId, date };
  }
  throw new Error('The recovery key could not be shown. Nothing was changed. Close PIToolkit and open it again.');
}

/** Runs a call that answers `{ ok }` or `{ ok: false, problem }`, logging only the outcome. */
async function run<Problem extends string>(
  operation: string,
  secrets: string[],
  problems: readonly Problem[],
  call: () => Promise<unknown>,
): Promise<LockResult<Problem>> {
  let answer: unknown;
  try {
    answer = await call();
  } catch (error) {
    throw failure(operation, error, secrets);
  }
  const result = readResult(answer, problems);
  log.info('Password step', { operation, outcome: result.ok ? 'ok' : result.problem });
  const damaged = !result.ok && result.problem === 'records-damaged';
  if ((result.ok && !['finishProtecting', 'stopProtecting', 'startAgain'].includes(operation)) || damaged) {
    // The status changed (unlocked, or found damaged); read it again for the screens.
    await lockState();
  }
  return result;
}

/**
 * A failure as an `Error` to show. The shell's message is shown, but never a
 * secret: if one appears in it (it should not), the message is replaced.
 */
function failure(operation: string, error: unknown, secrets: string[]): Error {
  let message = errorMessage(error);
  if (secrets.some((secret) => secret.length >= 4 && message.includes(secret))) {
    message = 'Something went wrong. Close PIToolkit and open it again.';
  }
  log.warn('Password step failed', { operation });
  return new Error(message);
}

// ---------------------------------------------------------------------------
// Preview: everything in memory, for the life of the page.

/** The fictional password preview uses for `?simulate=locked…`. Shown on preview's own hint line. */
export const PREVIEW_PASSWORD = 'preview-password';
/** The fictional recovery key preview uses for `?simulate=locked…`: `1234` sixteen times. */
export const PREVIEW_RECOVERY_GROUPS: readonly string[] = Array.from({ length: 16 }, () => '1234');
/** The fictional key ID preview uses for `?simulate=locked…`. */
export const PREVIEW_KEY_ID = 'F35F-A2ED-BC3B-8D60';

/** The states preview can start in with `?simulate=<name>`. */
export const PREVIEW_LOCK_SIMULATIONS = [
  'locked',
  'locked-no-key-file',
  'locked-key-file-damaged',
  'locked-newer',
  /** Turning protection on fails at the last step, with the records untouched. */
  'protect-fails',
  /** "Restore from a backup…" picks a protected backup, with its key file beside it (password: preview-password). */
  'restore-protected',
  /** The same, with its key file missing: only its recovery key (1234 typed 16 times) opens it. */
  'restore-protected-no-key-file',
  /** The one-time notices after a turn-on, a protected restore or a turn-off that did not happen. */
  'on-undone',
  'restore-undone',
  'off-undone',
  /** A password was set, but the records file is not where PIToolkit keeps it. */
  'locked-missing',
  /** The same, with the copy a turn-off made of the records waiting beside the key file. */
  'locked-missing-copy',
  /** The same, after a backup made with the same password, restored there, did not go in at the restart and is still waiting. */
  'locked-missing-restore-failed',
  /** A protected backup chosen on a PC with no records file and no password did not go in at the restart, and is still waiting. */
  'locked-missing-restore-waiting',
  /** The notice after starting again, when the copy a change to the password made could not take its set-aside name. */
  'started-again-copy-waiting',
  /** A key file from a newer version, and records the recovery key (1234 typed 16 times) does not open. */
  'locked-newer-records-damaged',
  /** The records file goes while the password screen is showing: the right password (preview-password) leads to the missing screen. */
  'locked-goes-missing',
  /** The password (preview-password) is right, but the records file is damaged. */
  'locked-damaged',
  /** The same, after a restore chosen from the damaged screen did not finish and is still waiting. */
  'locked-damaged-restore-failed',
  /** A protected backup waits to be restored onto records that are not protected; its password is asked first. */
  'locked-restore-waiting',
  /** The same, opened with its recovery key and a new password (preview-password), which is asked first. */
  'locked-restore-waiting-new',
  /** The recovery key (1234 typed 16 times) on records whose key file is damaged, which do not open with it. */
  'locked-key-file-damaged-records-damaged',
] as const;
export type PreviewLockSimulation = (typeof PREVIEW_LOCK_SIMULATIONS)[number];

/** The lock state preview was asked to simulate, or `null`. Always `null` inside the installed app. */
export function previewLockSimulation(): PreviewLockSimulation | null {
  if (insideApp || typeof window === 'undefined') return null;
  const asked = new URLSearchParams(window.location.search).get('simulate');
  return (PREVIEW_LOCK_SIMULATIONS as readonly string[]).includes(asked ?? '') ? (asked as PreviewLockSimulation) : null;
}

/** Preview's protected backup waiting to be restored onto records that are not protected. */
function waitingSimulation(): boolean {
  const asked = previewLockSimulation();
  return asked === 'locked-restore-waiting' || asked === 'locked-restore-waiting-new';
}

/** How long preview pretends a check takes, so the busy state can be seen. */
const PREVIEW_CHECK_MS = isTest ? 0 : 300;
const PREVIEW_PROTECT_MS = isTest ? 0 : 900;

interface PreviewMemory {
  on: boolean;
  unlocked: boolean;
  password: string;
  key: RecoveryKey | null;
  keyFile: KeyFileState;
  justSwitched: JustSwitched | undefined;
  keptCopy: boolean;
  /** `missing` or `damaged`, as the shell would find them. */
  found: 'missing' | 'damaged' | null;
  /** The records file goes once the password is typed (`locked-goes-missing`). */
  goesMissing: boolean;
  /** Made by `startProtecting`, waiting for `finishProtecting`. */
  pending: { password: string; key: RecoveryKey } | null;
  /** What the next restart puts in place. */
  atRestart:
    | { switchTo: 'on'; password: string; key: RecoveryKey }
    | { switchTo: 'off' }
    | { switchTo: 'started-again'; setAside: StartedAgain }
    | null;
}

type StartedAgain = Extract<JustSwitched, `started-again${string}`>;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PREVIEW_COPY_STAMP = '20261120-091500';
/** What preview's protected backup holds. */
function previewBackupInfo(path: string): DatabaseInfo {
  return {
    fileName: path.split(/[\\/]/).pop() ?? path,
    path,
    modifiedMs: Date.now() - 3 * 24 * 60 * 60 * 1000,
    size: 258_048,
    schemaVersion: 10,
    appSchemaVersion: 10,
    cases: 23,
    contacts: 41,
    invoices: 7,
  };
}
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = () => {
  const now = new Date();
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
};
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

function randomKey(): RecoveryKey {
  const hex = (count: number) => {
    const bytes = new Uint8Array(count);
    crypto.getRandomValues(bytes);
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const all = hex(32);
  const id = hex(8);
  return {
    groups: Array.from({ length: 16 }, (_, i) => all.slice(i * 4, i * 4 + 4)),
    keyId: id.match(/.{4}/g)!.join('-'),
    date: today(),
  };
}

const preview = (() => {
  let memory: PreviewMemory | null = null;

  function fresh(): PreviewMemory {
    const asked = previewLockSimulation();
    const base: PreviewMemory = {
      on: false,
      unlocked: false,
      password: '',
      key: null,
      keyFile: 'ok',
      justSwitched: undefined,
      keptCopy: false,
      found: null,
      goesMissing: false,
      pending: null,
      atRestart: null,
    };
    if (asked === 'on-undone' || asked === 'restore-undone' || asked === 'started-again-copy-waiting') return { ...base, justSwitched: asked };
    if (asked === null || asked === 'protect-fails' || asked.startsWith('restore-protected')) return base;
    if (asked === 'off-undone') {
      return { ...base, on: true, unlocked: false, password: PREVIEW_PASSWORD, justSwitched: 'off-undone', key: { groups: [...PREVIEW_RECOVERY_GROUPS], keyId: PREVIEW_KEY_ID, date: '2026-11-20' } };
    }
    // A protected install in preview also keeps one plain copy from before its password, as a restore would leave it.
    addPreviewKeptDatabase(`pitoolkit-before-restore-${PREVIEW_COPY_STAMP}.db`, 'beforeRestore');
    return {
      ...base,
      on: true,
      password: PREVIEW_PASSWORD,
      key: { groups: [...PREVIEW_RECOVERY_GROUPS], keyId: PREVIEW_KEY_ID, date: '2026-11-20' },
      keyFile:
        asked === 'locked-no-key-file'
          ? 'missing'
          : asked === 'locked-key-file-damaged' || asked === 'locked-key-file-damaged-records-damaged'
            ? 'damaged'
            : asked === 'locked-newer' || asked === 'locked-newer-records-damaged'
              ? 'newer'
              : 'ok',
      found:
        asked === 'locked-missing' ||
        asked === 'locked-missing-copy' ||
        asked === 'locked-missing-restore-failed' ||
        asked === 'locked-missing-restore-waiting'
          ? 'missing'
          : asked === 'locked-damaged' || asked === 'locked-damaged-restore-failed'
            ? 'damaged'
            : null,
      goesMissing: asked === 'locked-goes-missing',
    };
  }

  const mem = () => (memory ??= fresh());
  const ok = { ok: true } as const;
  const refuse = <P extends string>(problem: P) => ({ ok: false as const, problem });
  const requireOn = (m: PreviewMemory) => {
    if (!m.on || !m.key) throw new Error('Your records are not protected by a password.');
    return m.key;
  };

  return {
    reset() {
      memory = null;
    },
    state(): LockStatus {
      const m = mem();
      if (!m.on) return { state: 'off', justSwitched: m.justSwitched };
      if (m.found === 'missing') {
        return {
          state: 'missing',
          keyId: m.key?.keyId,
          keyFile: m.keyFile,
          copyWaiting: previewLockSimulation() === 'locked-missing-copy' ? true : undefined,
          restoreWaiting: previewLockSimulation() === 'locked-missing-restore-waiting' ? true : undefined,
        };
      }
      if (m.found === 'damaged' && m.unlocked) return { state: 'damaged', keyId: m.key?.keyId, keyFile: 'ok' };
      return {
        state: m.unlocked ? 'unlocked' : 'locked',
        keyId: m.key?.keyId,
        keyFile: m.keyFile,
        justSwitched: m.unlocked ? m.justSwitched : undefined,
        restoreWaiting: !m.unlocked && waitingSimulation() ? true : undefined,
        restoreNewPassword: !m.unlocked && previewLockSimulation() === 'locked-restore-waiting-new' ? true : undefined,
      };
    },
    async unlock(password: string) {
      await wait(PREVIEW_CHECK_MS);
      const m = mem();
      requireOn(m);
      if (m.keyFile !== 'ok' || password !== m.password) return refuse('wrong-password');
      if (m.goesMissing) {
        m.found = 'missing';
        return refuse('records-missing');
      }
      m.unlocked = true;
      if (m.found === 'damaged') return refuse('records-damaged');
      return ok;
    },
    async unlockWithRecoveryKey(recoveryKey: string, newPassword: string) {
      await wait(PREVIEW_CHECK_MS);
      const m = mem();
      if (!m.on && previewSimulation() === 'unreadable') {
        // The damaged-records screen's link: preview's damaged file "was protected" by the preview key.
        Object.assign(m, { on: true, key: { groups: [...PREVIEW_RECOVERY_GROUPS], keyId: PREVIEW_KEY_ID, date: '2026-11-20' } });
      }
      const key = requireOn(m);
      if (m.found === 'missing' || m.goesMissing) {
        m.found = 'missing';
        return refuse('records-missing');
      }
      if (!/^[0-9A-F]{64}$/.test(recoveryKey)) return refuse('not-a-recovery-key');
      const asked = previewLockSimulation();
      if (asked === 'locked-key-file-damaged-records-damaged' || asked === 'locked-newer-records-damaged') {
        return refuse('not-for-these-or-damaged');
      }
      if (recoveryKey !== key.groups.join('')) return refuse('not-for-these-records');
      if (passwordProblem(newPassword)) return refuse('password-too-short');
      // A key file from a newer version is set aside, not written over, and a new one made.
      m.password = newPassword;
      m.keyFile = 'ok';
      m.unlocked = true;
      if (m.found === 'damaged') return refuse('records-damaged');
      return ok;
    },
    async startProtecting(password: string) {
      await wait(PREVIEW_CHECK_MS);
      const m = mem();
      if (m.on) throw new Error('Your records are already protected by a password.');
      if (passwordProblem(password)) return refuse('password-too-short');
      m.pending = { password, key: randomKey() };
      return { ok: true, key: m.pending.key };
    },
    async finishProtecting(lastTwoGroups: string) {
      await wait(PREVIEW_PROTECT_MS);
      const m = mem();
      if (!m.pending) throw new Error('Start again: the recovery key was not made. Nothing was changed.');
      if (lastTwoGroups !== m.pending.key.groups.slice(14).join('')) return refuse('groups-do-not-match');
      if (previewLockSimulation() === 'protect-fails') {
        throw new Error(
          'Your records could not be protected (simulated: the protected copy did not match the records). Nothing was changed: they are as they were.',
        );
      }
      m.atRestart = { switchTo: 'on', password: m.pending.password, key: m.pending.key };
      m.pending = null;
      return ok;
    },
    cancelProtecting() {
      mem().pending = null;
    },
    async changePassword(oldPassword: string, newPassword: string) {
      await wait(PREVIEW_CHECK_MS);
      const m = mem();
      requireOn(m);
      if (oldPassword !== m.password) return refuse('wrong-password');
      if (passwordProblem(newPassword)) return refuse('password-too-short');
      m.password = newPassword;
      return ok;
    },
    async showRecoveryKey(password: string) {
      await wait(PREVIEW_CHECK_MS);
      const m = mem();
      const key = requireOn(m);
      if (password !== m.password) return refuse('wrong-password');
      return { ok: true, key };
    },
    async stopProtecting(password: string) {
      await wait(PREVIEW_PROTECT_MS);
      const m = mem();
      requireOn(m);
      if (password !== m.password) return refuse('wrong-password');
      m.atRestart = { switchTo: 'off' };
      return ok;
    },
    unprotectedCopy(): UnprotectedCopies {
      const m = mem();
      return { kept: m.keptCopy, fileName: m.keptCopy ? `pitoolkit-before-encryption-${PREVIEW_COPY_STAMP}.db` : undefined, others: m.on && (previewLockSimulation() ?? '').startsWith('locked') ? 1 : 0 };
    },
    backupNeedsKey(): BackupNeeds {
      const asked = previewLockSimulation();
      if (asked === 'restore-protected') return { needs: 'key', keyFile: 'ok' };
      if (asked === 'restore-protected-no-key-file') return { needs: 'key', keyFile: 'missing' };
      return { needs: 'nothing' };
    },
    async openProtectedBackup(path: string, answer: BackupAnswer) {
      await wait(PREVIEW_CHECK_MS);
      const m = mem();
      if ('password' in answer) {
        if (previewLockSimulation() !== 'restore-protected' || answer.password !== PREVIEW_PASSWORD) return refuse('wrong-password');
      } else {
        if (!/^[0-9A-F]{64}$/.test(answer.recoveryKey)) return refuse('not-a-recovery-key');
        if (answer.recoveryKey !== PREVIEW_RECOVERY_GROUPS.join('')) return refuse('not-for-this-backup');
        if (!m.on && passwordProblem(answer.newPassword ?? '')) return refuse('password-too-short');
      }
      return { ok: true as const, info: previewBackupInfo(path) };
    },
    async stageProtectedBackup(path: string): Promise<DatabaseInfo> {
      await wait(PREVIEW_CHECK_MS);
      return previewBackupInfo(path);
    },
    async deleteUnprotectedCopy() {
      const m = mem();
      if (m.on && !m.unlocked) return refuse('records-not-open');
      m.keptCopy = false;
      return ok;
    },
    async startAgain() {
      await wait(PREVIEW_PROTECT_MS);
      const m = mem();
      requireOn(m);
      if (m.unlocked && m.found !== 'damaged') throw new Error('Your records are open. Nothing was changed.');
      // What was set aside, as the shell notes it for the notice.
      const asked = previewLockSimulation();
      const setAside: StartedAgain =
        m.found === 'missing'
          ? asked === 'locked-missing-copy'
            ? 'started-again-copy'
            : 'started-again-missing'
          : waitingSimulation()
            ? 'started-again-own'
            : 'started-again';
      m.atRestart = { switchTo: 'started-again', setAside };
      return ok;
    },
    restart() {
      const m = mem();
      const next = m.atRestart;
      m.atRestart = null;
      m.pending = null;
      m.justSwitched = undefined;
      if (next !== null) m.found = null;
      if (next?.switchTo === 'on') {
        Object.assign(m, { on: true, password: next.password, key: next.key, keyFile: 'ok', keptCopy: true, justSwitched: 'on' });
      } else if (next?.switchTo === 'off') {
        Object.assign(m, { on: false, password: '', key: null, keptCopy: false, justSwitched: 'off' });
      } else if (next?.switchTo === 'started-again') {
        Object.assign(m, { on: false, password: '', key: null, keyFile: 'ok', keptCopy: false, justSwitched: next.setAside });
        // Its key file is kept beside it, under the same name with `.key`. Nothing but the key file when the records were missing.
        if (next.setAside !== 'started-again-missing') addPreviewKeptDatabase(`pitoolkit-locked-${stamp()}.db`, 'setAside');
      }
      m.unlocked = false;
    },
  };
})();
