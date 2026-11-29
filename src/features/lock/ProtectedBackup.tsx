// Restoring a protected backup: the one step that asks for the backup's own
// password (its key file is beside it), or its recovery key when that file
// is missing or the password is forgotten. Onto records that are not
// protected, the recovery key comes with a new password, because PIToolkit
// is then protected by the backup's key. A wrong answer is refused plainly
// and changes nothing: the backup is only read.
//
// Used by the restore screens (datasafety): `ProtectedBackupDialog` before
// the confirmation, and `protectedRestoreLine` inside it.

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import type { DatabaseInfo } from '../../lib/files';
import { openProtectedBackup, type KeyFileState, type LockStatus } from '../../lib/lock';
import { Button, Callout, Dialog, More } from '../../ui';
import { KeyField, PasswordField } from './Fields';
import { newPasswordErrors } from './ProtectDialog';
import { readRecoveryKey } from './recoveryKey';
import { WORDS } from './words';

/**
 * The install keeps its own password when a protected backup is restored:
 * its records are open, or the password was right but they are damaged,
 * or they are protected and not in their place.
 */
function keepsOwnPassword(status: LockStatus | null): boolean {
  return status?.state === 'unlocked' || status?.state === 'damaged' || status?.state === 'missing';
}

/** A protected backup, opened and checked: what it holds, and how it was opened. */
export interface OpenedBackup {
  info: DatabaseInfo;
  route: 'password' | 'recovery-key';
}

/**
 * The one line the confirmation shows for a protected backup: what the
 * install ends up with.
 */
export function protectedRestoreLine(opened: OpenedBackup, status: LockStatus | null): string {
  if (keepsOwnPassword(status)) return WORDS.backup.keepsYours;
  return opened.route === 'password' ? WORDS.backup.becomesProtected : WORDS.backup.becomesProtectedNew;
}

export function ProtectedBackupDialog({
  ask,
  status,
  onOpened,
  onClose,
}: {
  /** The backup chosen, and the state of the key file beside it. `null`: closed. */
  ask: { path: string; keyFile: KeyFileState } | null;
  /** Where protection stands on this PC. */
  status: LockStatus | null;
  onOpened: (opened: OpenedBackup) => void;
  onClose: () => void;
}) {
  const canUsePassword = ask?.keyFile === 'ok';
  const [mode, setMode] = useState<'password' | 'recovery-key'>('password');
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState('');
  const [again, setAgain] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLTextAreaElement>(null);
  // Onto protected records the install keeps its own password: none is chosen here.
  const needsNewPassword = !keepsOwnPassword(status);

  const clear = () => {
    setPassword('');
    setTyped('');
    setChosen('');
    setAgain('');
    setTried(false);
    setError(null);
    setProblem(null);
  };

  useEffect(() => {
    clear();
    setMode(ask?.keyFile === 'ok' ? 'password' : 'recovery-key');
  }, [ask]);

  const newErrors = tried && needsNewPassword ? newPasswordErrors(chosen, again) : { password: null, again: null };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ask || busy) return;
    setTried(true);
    setError(null);
    setProblem(null);
    let answer: Parameters<typeof openProtectedBackup>[1];
    if (mode === 'password') {
      if (password === '') {
        passwordRef.current?.focus();
        return;
      }
      answer = { password };
    } else {
      const key = readRecoveryKey(typed);
      if (key === null) {
        setError(WORDS.recover.notAKey);
        keyRef.current?.focus();
        return;
      }
      const found = newPasswordErrors(chosen, again);
      if (needsNewPassword && (found.password || found.again)) return;
      answer = needsNewPassword ? { recoveryKey: key, newPassword: chosen } : { recoveryKey: key };
    }
    setBusy(true);
    try {
      const result = await openProtectedBackup(ask.path, answer);
      if (result.ok && result.info) {
        const route = mode;
        clear();
        onOpened({ info: result.info, route });
        return;
      }
      if (!result.ok) {
        switch (result.problem) {
          case 'wrong-password':
            setError(WORDS.backup.wrong);
            passwordRef.current?.focus();
            passwordRef.current?.select?.();
            break;
          case 'not-a-recovery-key':
            setError(WORDS.recover.notAKey);
            keyRef.current?.focus();
            break;
          case 'not-for-this-backup':
            setError(WORDS.backup.notForThis);
            keyRef.current?.focus();
            break;
          case 'password-too-short':
            setProblem(WORDS.password.tooShort);
            break;
        }
      }
    } catch (failure) {
      setProblem(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    if (busy) return;
    clear();
    onClose();
  };

  const keyFileLine =
    ask?.keyFile === 'missing'
      ? WORDS.backup.keyFileMissing
      : ask?.keyFile === 'damaged'
        ? WORDS.backup.keyFileDamaged
        : ask?.keyFile === 'newer'
          ? WORDS.backup.keyFileNewer
          : null;

  return (
    <Dialog
      open={ask !== null}
      onClose={close}
      title={ask?.keyFile === 'missing' ? WORDS.backup.unreadableTitle : WORDS.backup.title}
      footer={
        <>
          <Button variant="primary" type="submit" form="lock-backup-form" busy={busy} busyLabel={WORDS.backup.checking}>
            {WORDS.backup.check}
          </Button>
          <Button variant="ghost" onClick={close} disabled={busy}>
            {WORDS.backup.cancel}
          </Button>
        </>
      }
    >
      <form id="lock-backup-form" className="form lock-form" onSubmit={(event) => void submit(event)} noValidate>
        {mode === 'password' ? (
          <>
            <p>{WORDS.backup.line}</p>
            <PasswordField
              label={WORDS.backup.label}
              value={password}
              onChange={(value) => {
                setPassword(value);
                setError(null);
              }}
              error={error}
              disabled={busy}
              inputRef={passwordRef}
              purpose="current-password"
              autoFocus
            />
            <button type="button" className="link" onClick={() => (clear(), setMode('recovery-key'))} disabled={busy}>
              {WORDS.backup.useKey}
            </button>
          </>
        ) : (
          <>
            {keyFileLine !== null && (
              <p>
                {keyFileLine}
                <More label="More about a backup’s key file">{WORDS.backup.keyFileMore}</More>
              </p>
            )}
            <p>{WORDS.backup.keyLine}</p>
            <KeyField
              label={WORDS.recover.keyLabel}
              value={typed}
              onChange={(value) => {
                setTyped(value);
                setError(null);
              }}
              hint={WORDS.recover.keyHint}
              error={error}
              disabled={busy}
              inputRef={keyRef}
              lines={2}
              autoFocus
            />
            {needsNewPassword && (
              <>
                <PasswordField
                  label={WORDS.backup.newLabel}
                  value={chosen}
                  onChange={setChosen}
                  hint={WORDS.backup.newHint}
                  error={newErrors.password}
                  disabled={busy}
                />
                <PasswordField label={WORDS.backup.againLabel} value={again} onChange={setAgain} error={newErrors.again} disabled={busy} />
              </>
            )}
            {canUsePassword && (
              <button type="button" className="link" onClick={() => (clear(), setMode('password'))} disabled={busy}>
                {WORDS.backup.usePassword}
              </button>
            )}
          </>
        )}
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
      </form>
    </Dialog>
  );
}
