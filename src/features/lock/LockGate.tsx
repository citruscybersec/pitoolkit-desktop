// The start-up screens for the password, shown by the shell before the
// start-up check and before anything opens the records:
//  - Enter your password (and "Forgot your password?", the recovery key).
//  - The key file is missing or damaged: straight to the recovery key.
//  - The key file was made by a newer version: say so; nothing is changed.
//  - Just after protection was turned on or off: a quiet confirmation, and
//    the kept unprotected copy with "Delete it now".
//
// When protection is off, not available, or already unlocked, `onOpen` is
// called at once and nothing is shown: start-up is as it always was.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { isPreview } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import {
  deleteUnprotectedCopy,
  lockState,
  PREVIEW_PASSWORD,
  previewLockSimulation,
  unlock,
  unlockWithRecoveryKey,
  unprotectedCopy,
  type LockStatus,
} from '../../lib/lock';
import { BrandMark, Button, Callout, Card, ConfirmDialog, More } from '../../ui';
import { KeyField, PasswordField } from './Fields';
import { newPasswordErrors } from './ProtectDialog';
import { readRecoveryKey } from './recoveryKey';
import { WORDS } from './words';

type Screen =
  | { kind: 'checking' }
  | { kind: 'unlock' }
  | { kind: 'recover'; keyFile: 'ok' | 'missing' | 'damaged' }
  | { kind: 'newer' }
  | { kind: 'after-on'; kept: boolean | null }
  | { kind: 'after-off' };

/** What follows from the status at start-up. `null`: open the app now. */
export function screenFor(status: LockStatus): Screen | null {
  switch (status.state) {
    case 'not-available':
      return null;
    case 'off':
      return status.justSwitched === 'off' ? { kind: 'after-off' } : null;
    case 'unlocked':
      return status.justSwitched === 'on' ? { kind: 'after-on', kept: null } : null;
    case 'locked':
      if (status.keyFile === 'newer') return { kind: 'newer' };
      if (status.keyFile === 'missing' || status.keyFile === 'damaged') return { kind: 'recover', keyFile: status.keyFile };
      return { kind: 'unlock' };
  }
}

export function LockGate({ onOpen }: { onOpen: () => void }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'checking' });

  async function decide() {
    // Never rejects: no answer is "not available", which opens as before.
    const next = screenFor(await lockState());
    if (next === null) {
      onOpen();
      return;
    }
    setScreen(next);
    if (next.kind === 'after-on') {
      const kept = await unprotectedCopy().then(
        (copy) => copy.kept,
        () => false,
      );
      setScreen({ kind: 'after-on', kept });
    }
  }

  useEffect(() => {
    void decide();
    // Once, at start-up.
  }, []);

  switch (screen.kind) {
    case 'checking':
      return null;
    case 'unlock':
      return <Unlock onUnlocked={() => void decide()} onForgot={() => setScreen({ kind: 'recover', keyFile: 'ok' })} />;
    case 'recover':
      return (
        <Recover
          keyFile={screen.keyFile}
          onUnlocked={() => void decide()}
          onBack={screen.keyFile === 'ok' ? () => setScreen({ kind: 'unlock' }) : undefined}
        />
      );
    case 'newer':
      return (
        <LockScreen title={WORDS.newer.title}>
          <p>{WORDS.newer.line}</p>
          <p>{WORDS.newer.next}</p>
        </LockScreen>
      );
    case 'after-on':
      return <AfterOn kept={screen.kept} onContinue={onOpen} />;
    case 'after-off':
      return (
        <LockScreen title={WORDS.after.offTitle}>
          <p>
            {WORDS.after.offLine}
            <More label="More about backups made with the password">{WORDS.after.offMore}</More>
          </p>
          <div className="actions">
            <Button variant="primary" onClick={onOpen} autoFocus>
              {WORDS.after.continue}
            </Button>
          </div>
        </LockScreen>
      );
  }
}

/** The preview's own hint line: what to type. */
function previewHint(): string {
  const asked = previewLockSimulation();
  if (asked !== null && asked !== 'protect-fails') {
    return `Preview mode. Simulating "${asked}". The password is ${PREVIEW_PASSWORD}; the recovery key is 1234 typed 16 times.`;
  }
  return 'Preview mode. The password is the one you chose; nothing is saved.';
}

/** The frame the start-up screens share: the whole window, scrolling in a short one. */
function LockScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="lock-gate">
      {isPreview && (
        <p className="callout callout-info" role="status">
          {previewHint()}
        </p>
      )}
      <Card className="lock-gate-card">
        <div className="wordmark lock-wordmark">
          <BrandMark />
          PIToolkit
        </div>
        <h1>{title}</h1>
        {children}
      </Card>
    </main>
  );
}

function Unlock({ onUnlocked, onForgot }: { onUnlocked: () => void; onForgot: () => void }) {
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    setWrong(false);
    if (password === '') {
      field.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await unlock(password);
      if (result.ok) {
        setPassword('');
        onUnlocked();
        return;
      }
      setWrong(true);
      field.current?.focus();
      field.current?.select?.();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <LockScreen title={WORDS.unlock.title}>
      <form className="lock-form" onSubmit={(event) => void submit(event)} noValidate>
        <PasswordField
          label={WORDS.unlock.label}
          value={password}
          onChange={(value) => {
            setPassword(value);
            setWrong(false);
          }}
          error={wrong ? WORDS.unlock.wrong : null}
          purpose="current-password"
          inputRef={field}
          autoFocus
        />
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        <div className="actions lock-gate-actions">
          <Button variant="primary" type="submit" busy={busy} busyLabel={WORDS.unlock.checking}>
            {WORDS.unlock.open}
          </Button>
          <button type="button" className="link" onClick={onForgot} disabled={busy}>
            {WORDS.unlock.forgot}
          </button>
        </div>
      </form>
    </LockScreen>
  );
}

function Recover({
  keyFile,
  onUnlocked,
  onBack,
}: {
  keyFile: 'ok' | 'missing' | 'damaged';
  onUnlocked: () => void;
  onBack?: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [tried, setTried] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const keyRef = useRef<HTMLTextAreaElement>(null);

  const errors = tried ? newPasswordErrors(password, again) : { password: null, again: null };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    setProblem(null);
    const key = readRecoveryKey(typed);
    const found = newPasswordErrors(password, again);
    setKeyError(key === null ? WORDS.recover.notAKey : null);
    if (key === null) {
      keyRef.current?.focus();
      return;
    }
    if (found.password || found.again) return;
    setBusy(true);
    try {
      const result = await unlockWithRecoveryKey(key, password);
      if (result.ok) {
        setTyped('');
        setPassword('');
        setAgain('');
        onUnlocked();
        return;
      }
      if (result.problem === 'password-too-short') {
        setProblem(WORDS.password.tooShort);
      } else {
        setKeyError(result.problem === 'not-a-recovery-key' ? WORDS.recover.notAKey : WORDS.recover.notForThese);
        keyRef.current?.focus();
      }
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <LockScreen title={WORDS.recover.title}>
      {keyFile !== 'ok' && (
        <p>
          {keyFile === 'missing' ? WORDS.recover.missing : WORDS.recover.damaged}
          <More label="More about the key file">{WORDS.recover.keyFileMore}</More>
        </p>
      )}
      <form className="form lock-form" onSubmit={(event) => void submit(event)} noValidate>
        <p>{WORDS.recover.line}</p>
        <KeyField
          label={WORDS.recover.keyLabel}
          value={typed}
          onChange={(value) => {
            setTyped(value);
            setKeyError(null);
          }}
          hint={WORDS.recover.keyHint}
          error={keyError}
          disabled={busy}
          inputRef={keyRef}
          lines={2}
          autoFocus
        />
        <PasswordField
          label={WORDS.recover.newLabel}
          value={password}
          onChange={setPassword}
          hint={WORDS.password.hint}
          error={errors.password}
          disabled={busy}
        />
        <PasswordField label={WORDS.recover.againLabel} value={again} onChange={setAgain} error={errors.again} disabled={busy} />
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        <div className="actions lock-gate-actions">
          <Button variant="primary" type="submit" busy={busy} busyLabel={WORDS.unlock.checking}>
            {WORDS.recover.open}
          </Button>
          {onBack && (
            <button type="button" className="link" onClick={onBack} disabled={busy}>
              {WORDS.recover.back}
            </button>
          )}
        </div>
        <p className="hint">
          {WORDS.recover.lostBoth}
          <More label="More about losing both">{WORDS.recover.lostBothMore}</More>
        </p>
      </form>
    </LockScreen>
  );
}

function AfterOn({ kept, onContinue }: { kept: boolean | null; onContinue: () => void }) {
  const [asking, setAsking] = useState(false);
  const [deleted, setDeleted] = useState(false);

  return (
    <LockScreen title={WORDS.after.onTitle}>
      <p>{WORDS.after.onLine}</p>
      {kept === true && !deleted && (
        <>
          <p>
            {WORDS.after.copyLine}
            <More label="More about the unprotected copy">{WORDS.after.copyMore}</More>
          </p>
          <div className="actions">
            <Button onClick={() => setAsking(true)}>{WORDS.after.deleteNow}</Button>
            <Button onClick={onContinue}>{WORDS.after.keep}</Button>
          </div>
        </>
      )}
      {deleted && <p role="status">{WORDS.after.deleted}</p>}
      {kept !== null && (kept === false || deleted) && (
        <div className="actions">
          <Button variant="primary" onClick={onContinue} autoFocus>
            {WORDS.after.continue}
          </Button>
        </div>
      )}
      <DeleteCopyDialog open={asking} onClose={() => setAsking(false)} onDeleted={() => setDeleted(true)} />
    </LockScreen>
  );
}

/** Asks before deleting the unprotected copy. Used here and in Settings. */
export function DeleteCopyDialog({ open, onClose, onDeleted }: { open: boolean; onClose: () => void; onDeleted: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      title={WORDS.deleteCopy.title}
      confirmLabel={WORDS.deleteCopy.confirm}
      destructive
      onConfirm={async () => {
        try {
          await deleteUnprotectedCopy();
        } catch (error) {
          throw new Error(`The copy was not deleted. ${errorMessage(error)}`);
        }
        onDeleted();
      }}
      onClose={onClose}
    >
      {WORDS.deleteCopy.body}
    </ConfirmDialog>
  );
}
