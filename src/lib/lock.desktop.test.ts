// The password contract inside the installed app, where each call goes to
// the shell. Above all: a shell that does not answer `lock_state` means
// protection is not available, never that the records are unlocked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shell = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('./env', () => ({ insideApp: true, isPreview: false, isTest: true }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: shell.invoke }));
vi.mock('@tauri-apps/plugin-log', () => ({ info: vi.fn(() => Promise.resolve()), warn: vi.fn(() => Promise.resolve()), error: vi.fn(() => Promise.resolve()) }));

const lock = await import('./lock');
const { clearSessionLogForTests, sessionLogLines } = await import('./log');

beforeEach(() => {
  lock.resetLockForTests();
  clearSessionLogForTests();
});

afterEach(() => {
  shell.invoke.mockReset();
  vi.useRealTimers();
});

describe('lock state from the shell', () => {
  it('is not available when the shell has no such command (today’s desktop build)', async () => {
    shell.invoke.mockRejectedValue('command lock_state not found');
    expect(await lock.lockState()).toEqual({ state: 'not-available' });
    expect(shell.invoke).toHaveBeenCalledWith('lock_state');
  });

  it('is not available when the shell never answers', async () => {
    vi.useFakeTimers();
    shell.invoke.mockReturnValue(new Promise(() => {}));
    const asked = lock.lockState();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await asked).toEqual({ state: 'not-available' });
  });

  it.each([[null], ['unlocked'], [{}], [{ state: 'open' }], [{ state: true }]])(
    'is not available, never unlocked, for an answer it cannot read: %j',
    async (answer) => {
      shell.invoke.mockResolvedValue(answer);
      expect(await lock.lockState()).toEqual({ state: 'not-available' });
    },
  );

  it('reads a good answer, and leaves out what it does not understand', async () => {
    shell.invoke.mockResolvedValue({ state: 'locked', keyId: 'F35F-A2ED-BC3B-8D60', keyFile: 'missing' });
    expect(await lock.lockState()).toEqual({ state: 'locked', keyId: 'F35F-A2ED-BC3B-8D60', keyFile: 'missing', justSwitched: undefined });
    shell.invoke.mockResolvedValue({ state: 'unlocked', keyId: 'not an id', keyFile: 'odd', justSwitched: 'on' });
    expect(await lock.lockState()).toEqual({ state: 'unlocked', keyId: undefined, keyFile: 'ok', justSwitched: 'on' });
    // A key ID is shown in full, as the key file writes it: a shorter one is not one.
    shell.invoke.mockResolvedValue({ state: 'locked', keyId: '7F3A-91C2' });
    expect((await lock.lockState()) as { keyId?: string }).toMatchObject({ keyId: undefined });
    shell.invoke.mockResolvedValue({ state: 'off', justSwitched: 'started-again' });
    expect(await lock.lockState()).toMatchObject({ state: 'off', justSwitched: 'started-again' });
    shell.invoke.mockResolvedValue({ state: 'off' });
    expect(await lock.lockState()).toEqual({ state: 'off', keyId: undefined, keyFile: undefined, justSwitched: undefined });
  });
});

describe('the other calls', () => {
  it('sends the password to the shell under the agreed names, and reads the outcome', async () => {
    shell.invoke.mockResolvedValueOnce({ ok: false, problem: 'wrong-password' });
    expect(await lock.unlock('river stone lamp')).toEqual({ ok: false, problem: 'wrong-password' });
    expect(shell.invoke).toHaveBeenCalledWith('unlock_records', { password: 'river stone lamp' });

    shell.invoke.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ state: 'unlocked' });
    expect(await lock.unlock('river stone lamp')).toEqual({ ok: true });

    shell.invoke.mockResolvedValueOnce({ ok: false, problem: 'not-for-these-records' });
    expect(await lock.unlockWithRecoveryKey('A'.repeat(64), 'a new password')).toEqual({ ok: false, problem: 'not-for-these-records' });
    expect(shell.invoke).toHaveBeenLastCalledWith('unlock_with_recovery_key', { recoveryKey: 'A'.repeat(64), newPassword: 'a new password' });

    shell.invoke.mockResolvedValueOnce({ ok: true });
    expect(await lock.finishProtecting('1A2B3C4D')).toEqual({ ok: true });
    expect(shell.invoke).toHaveBeenLastCalledWith('finish_protecting', { lastTwoGroups: '1A2B3C4D' });

    shell.invoke.mockResolvedValueOnce({ ok: true });
    expect(await lock.changePassword('old password', 'a new password')).toEqual({ ok: true });
    expect(shell.invoke).toHaveBeenCalledWith('change_password', { oldPassword: 'old password', newPassword: 'a new password' });

    shell.invoke.mockResolvedValueOnce({ ok: true });
    expect(await lock.stopProtecting('old password')).toEqual({ ok: true });
    expect(shell.invoke).toHaveBeenLastCalledWith('stop_protecting', { password: 'old password' });
  });

  it('reads the recovery key, and refuses one that is not 16 groups of 4', async () => {
    const key = { groups: Array.from({ length: 16 }, () => 'AB12'), keyId: 'F35F-A2ED-BC3B-8D60', date: '2026-11-28' };
    shell.invoke.mockResolvedValueOnce({ ok: true, key });
    expect(await lock.startProtecting('river stone lamp')).toEqual({ ok: true, key });
    shell.invoke.mockResolvedValueOnce({ ok: true, key: { ...key, groups: key.groups.slice(1) } });
    await expect(lock.showRecoveryKey('river stone lamp')).rejects.toThrow('could not be shown');
  });

  it('refuses an outcome it does not know, rather than guessing', async () => {
    shell.invoke.mockResolvedValueOnce({ ok: false, problem: 'something-new' });
    await expect(lock.unlock('river stone lamp')).rejects.toThrow('does not understand');
    shell.invoke.mockResolvedValueOnce(undefined);
    await expect(lock.unlock('river stone lamp')).rejects.toThrow('does not understand');
  });

  it('never shows or logs a password, even if the shell puts it in a message', async () => {
    shell.invoke.mockRejectedValueOnce('Could not open with "river stone lamp"');
    const error = (await lock.unlock('river stone lamp').catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain('river stone lamp');
    // Nothing is said about what changed: the shell's own words were replaced, so it is not known.
    expect(error.message).toBe('Something went wrong. Close PIToolkit and open it again.');
    shell.invoke.mockRejectedValueOnce('The disk is full.');
    await expect(lock.changePassword('old password', 'a new password')).rejects.toThrow('The disk is full.');
    expect(sessionLogLines().join('\n')).not.toMatch(/river stone lamp|old password|a new password/);
  });

  it('starts again through its own command, and passes on a refusal to delete the copy too early', async () => {
    shell.invoke.mockResolvedValueOnce({ ok: true });
    expect(await lock.startAgain()).toEqual({ ok: true });
    expect(shell.invoke).toHaveBeenLastCalledWith('start_again_without_records');
    shell.invoke.mockRejectedValueOnce('The records file is in use by another program.');
    await expect(lock.startAgain()).rejects.toThrow('in use by another program');
    shell.invoke.mockResolvedValueOnce({ ok: false, problem: 'records-not-open' });
    expect(await lock.deleteUnprotectedCopy()).toEqual({ ok: false, problem: 'records-not-open' });
    expect(shell.invoke).toHaveBeenLastCalledWith('delete_unprotected_copy');
  });

  it('restarts through the shell’s own restart', async () => {
    shell.invoke.mockResolvedValueOnce(undefined);
    await lock.restartToSwitch();
    expect(shell.invoke).toHaveBeenCalledWith('restart_app', undefined, undefined);
    expect(lock.restartCount()).toBe(0);
  });
});
