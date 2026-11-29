// The password contract's preview side: everything in memory, as the screens
// see it in a browser. The desktop side is in lock.desktop.test.ts.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installTestDom } from '../app/testDom';
import { listKeptDatabases } from './files';
import {
  cancelProtecting,
  changePassword,
  currentLockStatus,
  deleteUnprotectedCopy,
  finishProtecting,
  lockState,
  passwordProblem,
  PREVIEW_KEY_ID,
  PREVIEW_PASSWORD,
  PREVIEW_RECOVERY_GROUPS,
  resetLockForTests,
  restartCount,
  restartToSwitch,
  showRecoveryKey,
  startAgain,
  startProtecting,
  stopProtecting,
  unlock,
  unlockWithRecoveryKey,
  unprotectedCopy,
} from './lock';

let dom: ReturnType<typeof installTestDom>;

beforeEach(() => {
  dom = installTestDom();
  dom.win.location.search = '';
  resetLockForTests();
});

afterEach(() => dom.remove());

const simulate = (name: string) => {
  dom.win.location.search = `?simulate=${name}`;
  resetLockForTests();
};

/** Turns protection on with `password` and restarts; returns the recovery key. */
async function turnOn(password: string) {
  const started = await startProtecting(password);
  expect(started.ok).toBe(true);
  const key = started.key!;
  expect(await finishProtecting(key.groups.slice(14).join(''))).toEqual({ ok: true });
  await restartToSwitch();
  return key;
}

describe('passwordProblem', () => {
  it('asks for at least 10 characters and nothing else', () => {
    expect(passwordProblem('')).toBe('too-short');
    expect(passwordProblem('123456789')).toBe('too-short');
    expect(passwordProblem('1234567890')).toBeNull();
    expect(passwordProblem('aaaaaaaaaa')).toBeNull();
    // Counted as characters, not as the bytes or code units behind them.
    expect(passwordProblem('ñandú🙂🙂🙂🙂🙂')).toBeNull();
    expect(passwordProblem('🙂🙂🙂🙂🙂')).toBe('too-short');
  });
});

describe('preview: off at first', () => {
  it('reports protection as off, and remembers it for the screens', async () => {
    expect(currentLockStatus()).toBeNull();
    expect(await lockState()).toEqual({ state: 'off', justSwitched: undefined });
    expect(currentLockStatus()?.state).toBe('off');
    expect(await unprotectedCopy()).toEqual({ kept: false, fileName: undefined, others: 0 });
  });

  it('refuses a short password before making a key', async () => {
    expect(await startProtecting('short')).toEqual({ ok: false, problem: 'password-too-short' });
  });

  it('makes a key of 16 groups of 4, a key ID and today’s date, changing nothing yet', async () => {
    const started = await startProtecting('river stone lamp');
    expect(started.ok).toBe(true);
    expect(started.key!.groups).toHaveLength(16);
    for (const group of started.key!.groups) expect(group).toMatch(/^[0-9A-F]{4}$/);
    expect(started.key!.keyId).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(started.key!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await lockState()).state).toBe('off');
  });

  it('refuses groups that do not match, and forgets the key when cancelled', async () => {
    const started = await startProtecting('river stone lamp');
    expect(await finishProtecting('00000000')).toEqual({ ok: false, problem: 'groups-do-not-match' });
    await cancelProtecting();
    await expect(finishProtecting(started.key!.groups.slice(14).join(''))).rejects.toThrow('Nothing was changed');
  });

  it('turns on only at the restart, then asks for the password', async () => {
    const started = await startProtecting('river stone lamp');
    await finishProtecting(started.key!.groups.slice(14).join(''));
    // Before the restart nothing has changed.
    expect((await lockState()).state).toBe('off');
    const before = restartCount();
    await restartToSwitch();
    expect(restartCount()).toBe(before + 1);
    expect(currentLockStatus()).toBeNull();
    expect(await lockState()).toEqual({ state: 'locked', keyId: started.key!.keyId, keyFile: 'ok', justSwitched: undefined });
  });
});

describe('preview: protected', () => {
  it('unlocks with the right password only, then says it was just turned on, with the copy kept', async () => {
    await turnOn('river stone lamp');
    expect(await unlock('river stone lump')).toEqual({ ok: false, problem: 'wrong-password' });
    expect((await lockState()).state).toBe('locked');
    expect(await unlock('river stone lamp')).toEqual({ ok: true });
    expect(await lockState()).toMatchObject({ state: 'unlocked', justSwitched: 'on' });
    expect(await unprotectedCopy()).toMatchObject({ kept: true, fileName: 'pitoolkit-before-encryption-20261120-091500.db' });
    await deleteUnprotectedCopy();
    // Deleted; preview keeps one other unprotected copy while the password is on.
    expect(await unprotectedCopy()).toEqual({ kept: false, fileName: undefined, others: 1 });
  });

  it('says "just turned on" only at the first start after it', async () => {
    await turnOn('river stone lamp');
    await restartToSwitch();
    await unlock('river stone lamp');
    expect(await lockState()).toMatchObject({ state: 'unlocked', justSwitched: undefined });
  });

  it('changes the password, keeping the recovery key', async () => {
    const key = await turnOn('river stone lamp');
    await unlock('river stone lamp');
    expect(await changePassword('wrong one!!', 'a newer password')).toEqual({ ok: false, problem: 'wrong-password' });
    expect(await changePassword('river stone lamp', 'short')).toEqual({ ok: false, problem: 'password-too-short' });
    expect(await changePassword('river stone lamp', 'a newer password')).toEqual({ ok: true });
    expect(await showRecoveryKey('river stone lamp')).toEqual({ ok: false, problem: 'wrong-password' });
    const shown = await showRecoveryKey('a newer password');
    expect(shown.key).toEqual(key);
  });

  it('stops protecting only with the password, at the restart', async () => {
    await turnOn('river stone lamp');
    await unlock('river stone lamp');
    expect(await stopProtecting('wrong password')).toEqual({ ok: false, problem: 'wrong-password' });
    expect(await stopProtecting('river stone lamp')).toEqual({ ok: true });
    expect((await lockState()).state).toBe('unlocked');
    await restartToSwitch();
    expect(await lockState()).toEqual({ state: 'off', justSwitched: 'off' });
  });

  it('opens with the recovery key and a new password, refusing everything else', async () => {
    const key = await turnOn('river stone lamp');
    const typed = key.groups.join('');
    expect(await unlockWithRecoveryKey('1234', 'a new password')).toEqual({ ok: false, problem: 'not-a-recovery-key' });
    expect(await unlockWithRecoveryKey('A'.repeat(64), 'a new password')).toEqual({ ok: false, problem: 'not-for-these-records' });
    expect(await unlockWithRecoveryKey(typed, 'short')).toEqual({ ok: false, problem: 'password-too-short' });
    expect(await unlockWithRecoveryKey(typed, 'a new password')).toEqual({ ok: true });
    await restartToSwitch();
    expect(await unlock('river stone lamp')).toEqual({ ok: false, problem: 'wrong-password' });
    expect(await unlock('a new password')).toEqual({ ok: true });
  });
});

describe('preview: starting again with both lost', () => {
  it('sets the locked records aside at the restart, starting with no password, and lists them as kept', async () => {
    simulate('locked');
    expect(await startAgain()).toEqual({ ok: true });
    // Nothing changes until the restart.
    expect((await lockState()).state).toBe('locked');
    await restartToSwitch();
    expect(await lockState()).toEqual({ state: 'off', justSwitched: 'started-again' });
    const kept = await listKeptDatabases();
    expect(kept.files.map((file) => file.fileName).join(' ')).toMatch(/pitoolkit-locked-\d{8}-\d{6}\.db/);
    // Only once.
    await restartToSwitch();
    expect(await lockState()).toEqual({ state: 'off', justSwitched: undefined });
  });

  it('is not offered once the records are open', async () => {
    simulate('locked');
    await unlock(PREVIEW_PASSWORD);
    await expect(startAgain()).rejects.toThrow('Nothing was changed');
  });

  it('refuses to delete the unprotected copy before the protected records have opened', async () => {
    await turnOn('river stone lamp');
    expect(await deleteUnprotectedCopy()).toEqual({ ok: false, problem: 'records-not-open' });
    expect(await unprotectedCopy()).toMatchObject({ kept: true, fileName: 'pitoolkit-before-encryption-20261120-091500.db' });
  });
});

describe('preview simulations', () => {
  it('?simulate=locked starts locked, with the fictional password and key', async () => {
    simulate('locked');
    expect(await lockState()).toEqual({ state: 'locked', keyId: PREVIEW_KEY_ID, keyFile: 'ok', justSwitched: undefined });
    expect(await unlock(PREVIEW_PASSWORD)).toEqual({ ok: true });
  });

  it.each([
    ['locked-no-key-file', 'missing'],
    ['locked-key-file-damaged', 'damaged'],
    ['locked-newer', 'newer'],
  ])('?simulate=%s reports the key file as %s, and the password cannot open it', async (name, keyFile) => {
    simulate(name);
    expect(await lockState()).toMatchObject({ state: 'locked', keyFile });
    expect(await unlock(PREVIEW_PASSWORD)).toEqual({ ok: false, problem: 'wrong-password' });
  });

  it('a missing key file is replaced by opening with the recovery key', async () => {
    simulate('locked-no-key-file');
    expect(await unlockWithRecoveryKey(PREVIEW_RECOVERY_GROUPS.join(''), 'a new password')).toEqual({ ok: true });
    expect(await lockState()).toMatchObject({ keyFile: 'ok' });
  });

  it('?simulate=protect-fails fails at the last step, leaving the records as they were', async () => {
    simulate('protect-fails');
    const started = await startProtecting('river stone lamp');
    await expect(finishProtecting(started.key!.groups.slice(14).join(''))).rejects.toThrow('Simulated');
    await restartToSwitch();
    expect((await lockState()).state).toBe('off');
  });
});
