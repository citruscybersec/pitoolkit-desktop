// Turning protection on, from Settings and from the set-up guide, in three
// steps: choose the password (with the warning and "Back up now" first), see
// and print the recovery key, type back its last two groups. Then PIToolkit
// restarts and asks for the password.
//
// Nothing on disk changes until the last step. Cancelling before it forgets
// the key that was made. Every secret is held in this dialog's state only,
// and forgotten when it closes.

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import {
  cancelProtecting,
  finishProtecting,
  passwordProblem,
  restartToSwitch,
  startProtecting,
  type RecoveryKey,
} from '../../lib/lock';
import { Button, Callout, Dialog, More } from '../../ui';
import { KeyField, PasswordField } from './Fields';
import { readLastTwoGroups } from './recoveryKey';
import { RecoveryKeyView } from './RecoveryKeyView';
import { WORDS } from './words';

/** How long to wait for the restart before saying it did not happen (as a restore does). */
export const RESTART_WAIT_MS = 10_000;

/** Makes a backup now. Resolves to whether it went only to memory (preview). Throws a plain message. */
export type BackUpNow = () => Promise<{ inMemoryOnly: boolean }>;

type Step = 'password' | 'key' | 'check' | 'restarting' | 'not-restarted';

const FORM = 'lock-protect-form';
const CHECK_FORM = 'lock-protect-check';

/** The problem with a new password and its repeat, in words, or `null`. */
export function newPasswordErrors(password: string, again: string): { password: string | null; again: string | null } {
  if (passwordProblem(password) === 'too-short') return { password: WORDS.password.tooShort, again: null };
  if (password !== again) return { password: null, again: WORDS.password.notSame };
  return { password: null, again: null };
}

export function ProtectDialog({
  open,
  onClose,
  backUp,
  beforeProtecting,
  onNotProtected,
}: {
  open: boolean;
  onClose: () => void;
  /** Offered as "Back up now" before anything else. Left out when there is no way to back up. */
  backUp?: BackUpNow;
  /**
   * Awaited just before the protected copy of the records is made. Whatever it
   * saves is in that copy; anything saved after the copy is made is left behind
   * in the unprotected records at the restart. It must not reject. (The guide
   * marks itself finished here.)
   */
  beforeProtecting?: () => Promise<void>;
  /** The protected copy was not made after all: the records are as they were, apart from what `beforeProtecting` saved. */
  onNotProtected?: () => void;
}) {
  const [step, setStep] = useState<Step>('password');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [tried, setTried] = useState(false);
  const [key, setKey] = useState<RecoveryKey | null>(null);
  const [lastTwo, setLastTwo] = useState('');
  const [checkError, setCheckError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backupNote, setBackupNote] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const checkRef = useRef<HTMLInputElement>(null);

  // Everything is forgotten whenever the dialog opens or closes.
  useEffect(() => {
    setStep('password');
    setPassword('');
    setAgain('');
    setTried(false);
    setKey(null);
    setLastTwo('');
    setCheckError(null);
    setBusy(false);
    setProblem(null);
    setBackupNote(null);
  }, [open]);

  // Each step starts with the keyboard on its first control.
  useEffect(() => {
    if (step === 'check') checkRef.current?.focus();
    if (step === 'key' && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      document.querySelector<HTMLElement>('dialog[open] .dialog-body button')?.focus();
    }
  }, [step]);

  // The restart is asked for; if the window is still here a while later, it did not happen.
  useEffect(() => {
    if (step !== 'restarting') return;
    const timer = setTimeout(() => setStep('not-restarted'), RESTART_WAIT_MS);
    return () => clearTimeout(timer);
  }, [step]);

  const errors = tried ? newPasswordErrors(password, again) : { password: null, again: null };

  function close() {
    if (step === 'restarting') return;
    if (key !== null && step !== 'not-restarted') {
      // Nothing on disk had changed; the shell forgets the key it made.
      cancelProtecting().catch(() => {
        // Logged by the contract; nothing was changed either way.
      });
    }
    setPassword('');
    setAgain('');
    setKey(null);
    setLastTwo('');
    onClose();
  }

  async function backUpNow() {
    if (!backUp) return;
    setBackupNote(null);
    setBackingUp(true);
    try {
      const result = await backUp();
      setBackupNote({ tone: 'info', text: result.inMemoryOnly ? WORDS.protect.backedUpPreview : WORDS.protect.backedUp });
    } catch (error) {
      setBackupNote({ tone: 'warning', text: errorMessage(error) });
    } finally {
      setBackingUp(false);
    }
  }

  async function choose(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    setProblem(null);
    const found = newPasswordErrors(password, again);
    if (found.password || found.again) {
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await startProtecting(password);
      if (!result.ok || !result.key) {
        setProblem(WORDS.password.tooShort);
        return;
      }
      setKey(result.key);
      setStep('key');
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function finish(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    const typed = readLastTwoGroups(lastTwo);
    if (typed === null || !key || typed !== key.groups.slice(14).join('')) {
      setCheckError(WORDS.protect.notMatching);
      checkRef.current?.focus();
      return;
    }
    setCheckError(null);
    setBusy(true);
    try {
      await beforeProtecting?.();
      const result = await finishProtecting(typed);
      if (!result.ok) {
        onNotProtected?.();
        setCheckError(WORDS.protect.notMatching);
        return;
      }
    } catch (error) {
      onNotProtected?.();
      // The shell's message says what happened and what was changed, if anything.
      setProblem(errorMessage(error));
      return;
    } finally {
      setBusy(false);
    }
    // The secrets are no longer needed on this screen.
    setPassword('');
    setAgain('');
    setLastTwo('');
    setKey(null);
    setStep('restarting');
    try {
      await restartToSwitch();
    } catch {
      setStep('not-restarted');
    }
  }

  const problemCallout = problem !== null && (
    <Callout tone="warning">
      <p>{problem}</p>
    </Callout>
  );

  if (step === 'restarting' || step === 'not-restarted') {
    return (
      <Dialog
        open={open}
        onClose={close}
        title={step === 'restarting' ? WORDS.protect.restarting : WORDS.protect.notRestartedTitle}
        size="medium"
        footer={
          step === 'not-restarted' ? (
            <Button variant="primary" onClick={close}>
              Close
            </Button>
          ) : undefined
        }
      >
        <p>{step === 'restarting' ? WORDS.after.onLine : WORDS.protect.notRestarted}</p>
      </Dialog>
    );
  }

  if (step === 'key' && key) {
    return (
      <Dialog
        open={open}
        onClose={close}
        title={WORDS.protect.keyTitle}
        size="large"
        footer={
          <>
            <Button variant="primary" onClick={() => setStep('check')}>
              {WORDS.protect.next}
            </Button>
            <Button variant="ghost" onClick={close}>
              {WORDS.protect.cancel}
            </Button>
          </>
        }
      >
        <p>{WORDS.protect.keyLine}</p>
        <RecoveryKeyView recoveryKey={key} />
      </Dialog>
    );
  }

  if (step === 'check' && key) {
    return (
      <Dialog
        open={open}
        onClose={close}
        title={WORDS.protect.checkTitle}
        size="medium"
        initialFocus={checkRef}
        footer={
          <>
            <Button variant="primary" type="submit" form={CHECK_FORM} busy={busy} busyLabel={WORDS.protect.finishing}>
              {WORDS.protect.finish}
            </Button>
            <Button onClick={() => setStep('key')} disabled={busy}>
              {WORDS.protect.back}
            </Button>
            <Button variant="ghost" onClick={close} disabled={busy}>
              {WORDS.protect.cancel}
            </Button>
          </>
        }
      >
        <form id={CHECK_FORM} className="form lock-form" onSubmit={(event) => void finish(event)} noValidate>
          <p>{WORDS.protect.checkLine}</p>
          <KeyField
            label={WORDS.protect.checkLabel}
            value={lastTwo}
            onChange={(value) => {
              setLastTwo(value);
              setCheckError(null);
            }}
            hint={WORDS.protect.checkHint}
            error={checkError}
            disabled={busy}
            inputRef={checkRef}
          />
          {problemCallout}
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={WORDS.protect.title}
      size="medium"
      initialFocus={passwordRef}
      footer={
        <>
          <Button variant="primary" type="submit" form={FORM} busy={busy} busyLabel={WORDS.protect.making}>
            {WORDS.protect.next}
          </Button>
          <Button variant="ghost" onClick={close} disabled={busy}>
            {WORDS.protect.cancel}
          </Button>
        </>
      }
    >
      <p>
        {WORDS.protect.line} {WORDS.what.line}
        <More label="More about what is protected">{WORDS.what.more}</More>
      </p>
      <Callout tone="warning">
        <p>
          <strong>{WORDS.lostBoth}</strong>
        </p>
      </Callout>
      {backUp && (
        <div className="lock-backup-first">
          <p>{WORDS.protect.backUpLine}</p>
          <Button onClick={() => void backUpNow()} busy={backingUp} busyLabel={WORDS.protect.backingUp} disabled={busy}>
            {WORDS.protect.backUp}
          </Button>
        </div>
      )}
      {backupNote !== null && (
        <Callout tone={backupNote.tone}>
          <p>{backupNote.text}</p>
        </Callout>
      )}
      <form id={FORM} className="form lock-form" onSubmit={(event) => void choose(event)} noValidate>
        <PasswordField
          label={WORDS.protect.newLabel}
          value={password}
          onChange={setPassword}
          hint={WORDS.password.hint}
          error={errors.password}
          disabled={busy}
          inputRef={passwordRef}
        />
        <PasswordField label={WORDS.protect.againLabel} value={again} onChange={setAgain} error={errors.again} disabled={busy} />
        {problemCallout}
      </form>
    </Dialog>
  );
}
