// The start-up screens for the password, shown by the shell before the
// start-up check and before anything opens the records:
//  - Enter your password (and "Forgot your password?", the recovery key).
//  - The key file is missing or damaged: straight to the recovery key.
//  - The key file was made by a newer version: say so; nothing is changed.
//    The recovery key still opens the records (the newer key file is set
//    aside, not written over).
//  - Both the password and the recovery key are lost: start again with no
//    records, the locked ones set aside (never deleted).
//  - A password was set, but the records file is not where PIToolkit keeps
//    it: say so, with Try again (a restart), a restore of a backup made with
//    the password, and Start again. Nothing is opened, made, removed or set
//    aside, so no new, empty records are made and the key file stays. Also
//    when the file goes while the password screen is showing: the right
//    password then leads here. A backup restored here that did not go in at
//    the restart is said, still waiting, with Try again and Cancel the
//    restore (which keeps the key file). A protected backup chosen on a PC
//    with no records file and no password that did not go in gets its own
//    screen: there are no protected records to look for.
//  - The password or recovery key was right, but the records file is
//    damaged: say so, and offer a restore, which keeps the password. A
//    restore chosen there that did not finish is said, with its way on.
//
// The restore and the support file come from the shell (`extras`), because
// they belong to the data-safety feature.
//
// When protection is off, not available, or already unlocked, `onOpen` is
// called at once and nothing is shown: start-up is as it always was. The
// one-time notices after a change (Notice.tsx) come later, once the
// records have opened.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { isPreview } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { cancelRestore, getStartupReport, type RestoreOutcome } from '../../lib/files';
import {
  lockState,
  PREVIEW_PASSWORD,
  previewLockSimulation,
  restartToSwitch,
  startAgain,
  tryAgainByRestarting,
  unlock,
  unlockWithRecoveryKey,
  type LockStatus,
} from '../../lib/lock';
import { BrandMark, Button, Callout, Card, ConfirmDialog, More } from '../../ui';
import { KeyField, PasswordField } from './Fields';
import { newPasswordErrors } from './ProtectDialog';
import { readRecoveryKey } from './recoveryKey';
import { WORDS } from './words';

type RecoverKeyFile = 'ok' | 'missing' | 'damaged' | 'newer';

type Screen =
  | { kind: 'checking' }
  | { kind: 'unlock' }
  | { kind: 'recover'; keyFile: RecoverKeyFile }
  | { kind: 'newer' }
  | { kind: 'missing'; copyWaiting: boolean; restoreWaiting: boolean }
  | { kind: 'damaged' };

/** What the shell hands the start-up screens from the data-safety feature. */
export interface GateExtras {
  /** "Restore from a backup…", which restarts once a backup is ready. */
  restore?: ReactNode;
  /** "Save a support file…". */
  support?: ReactNode;
}

/** What follows from the status at start-up. `null`: open the app now. */
export function screenFor(status: LockStatus): Screen | null {
  switch (status.state) {
    case 'not-available':
      return null;
    case 'off':
    case 'unlocked':
      return null;
    case 'missing':
      return { kind: 'missing', copyWaiting: status.copyWaiting === true, restoreWaiting: status.restoreWaiting === true };
    case 'damaged':
      return { kind: 'damaged' };
    case 'locked':
      if (status.keyFile === 'newer') return { kind: 'newer' };
      if (status.keyFile === 'missing' || status.keyFile === 'damaged') return { kind: 'recover', keyFile: status.keyFile };
      return { kind: 'unlock' };
  }
}

export function LockGate({ onOpen, extras = {} }: { onOpen: () => void; extras?: GateExtras }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'checking' });
  const [restoreWaiting, setRestoreWaiting] = useState<'backup' | 'new' | null>(null);

  async function decide() {
    // Never rejects: no answer is "not available", which opens as before.
    const status = await lockState();
    setRestoreWaiting(
      status.state === 'locked' && status.restoreWaiting === true ? (status.restoreNewPassword === true ? 'new' : 'backup') : null,
    );
    const next = screenFor(status);
    if (next === null) {
      onOpen();
      return;
    }
    setScreen(next);
  }

  useEffect(() => {
    void decide();
    // Once, at start-up.
  }, []);

  switch (screen.kind) {
    case 'checking':
      return null;
    case 'unlock':
      return (
        <Unlock
          restoreWaiting={restoreWaiting}
          onUnlocked={() => void decide()}
          onForgot={() => setScreen({ kind: 'recover', keyFile: 'ok' })}
        />
      );
    case 'missing':
      return screen.restoreWaiting ? (
        <RestoreNotPut support={extras.support} />
      ) : (
        <Missing extras={extras} copyWaiting={screen.copyWaiting} />
      );
    case 'damaged':
      return <Damaged extras={extras} />;
    case 'recover':
      return (
        <Recover
          keyFile={screen.keyFile}
          restoreWaiting={restoreWaiting !== null}
          support={extras.support}
          onUnlocked={() => void decide()}
          onBack={
            screen.keyFile === 'ok'
              ? () => setScreen({ kind: 'unlock' })
              : screen.keyFile === 'newer'
                ? () => setScreen({ kind: 'newer' })
                : undefined
          }
        />
      );
    case 'newer':
      return (
        <LockScreen title={WORDS.newer.title}>
          <p>{WORDS.newer.line}</p>
          <p>{WORDS.newer.next}</p>
          <div className="actions lock-gate-actions">
            <button type="button" className="link" onClick={() => setScreen({ kind: 'recover', keyFile: 'newer' })}>
              {WORDS.recover.useKey}
            </button>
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
export function LockScreen({ title, children, previewLine }: { title: string; children: ReactNode; previewLine?: string }) {
  return (
    <main className="lock-gate">
      {isPreview && (
        <p className="callout callout-info" role="status">
          {previewLine ?? previewHint()}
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

function Unlock({
  restoreWaiting,
  onUnlocked,
  onForgot,
}: {
  /** A protected backup waits to be restored: `backup` wants its own password, `new` the one chosen with its recovery key. */
  restoreWaiting: 'backup' | 'new' | null;
  onUnlocked: () => void;
  onForgot: () => void;
}) {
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
      // Damaged or missing records: the shell's state now says which screen follows.
      if (result.ok || result.problem === 'records-damaged' || result.problem === 'records-missing') {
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
      {restoreWaiting !== null && <p>{restoreWaiting === 'new' ? WORDS.unlock.restoreWaitingNew : WORDS.unlock.restoreWaiting}</p>}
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
      {restoreWaiting !== null && <CancelWaitingRestore disabled={busy} />}
    </LockScreen>
  );
}

/** A protected backup waits to be restored onto records that are not protected: give it up, and open as before. */
function CancelWaitingRestore({ disabled }: { disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function cancel() {
    setBusy(true);
    setProblem(null);
    try {
      await cancelRestore();
      await restartToSwitch();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lock-start-again">
      <p className="hint">{WORDS.unlock.cancelRestoreLine}</p>
      <Button variant="ghost" onClick={() => void cancel()} busy={busy} busyLabel={WORDS.unlock.cancellingRestore} disabled={disabled}>
        {WORDS.unlock.cancelRestore}
      </Button>
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
    </div>
  );
}

/** "Try again": PIToolkit restarts and looks for the records afresh. */
function TryAgain() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Button
        variant="primary"
        busy={busy}
        busyLabel={WORDS.missing.trying}
        onClick={() => {
          setBusy(true);
          setProblem(null);
          tryAgainByRestarting().catch(() => {
            setBusy(false);
            setProblem(WORDS.missing.notRestarted);
          });
        }}
      >
        {WORDS.missing.tryAgain}
      </Button>
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
    </>
  );
}

/**
 * A password was set, but the records file is not where PIToolkit keeps it.
 * Nothing is opened, made, removed or set aside. `copyWaiting`: a copy a
 * change to the password made of the records is kept beside the key file.
 */
function Missing({ extras, copyWaiting }: { extras: GateExtras; copyWaiting: boolean }) {
  const [startingAgain, setStartingAgain] = useState(false);
  const restore = useFailedRestore();
  return (
    <LockScreen title={WORDS.missing.title}>
      <p>{WORDS.missing.line}</p>
      <FailedRestore restore={restore} cancelled={WORDS.missing.restoreCancelled} />
      <p>
        {WORDS.missing.check}
        <More label="More about the records file">{WORDS.missing.checkMore}</More>
      </p>
      {copyWaiting && <p>{WORDS.missing.copyLine}</p>}
      <div className="actions lock-gate-actions">
        <TryAgain />
        {extras.support}
      </div>
      {extras.restore !== undefined && !copyWaiting && (
        <>
          <p>
            {WORDS.missing.restoreLine}
            <More label="More about which backups">{WORDS.missing.restoreMore}</More>
          </p>
          {extras.restore}
        </>
      )}
      <div className="lock-start-again">
        <p className="hint">{WORDS.missing.goneLine}</p>
        <Button variant="ghost" onClick={() => setStartingAgain(true)}>
          {WORDS.recover.startAgain}
        </Button>
      </div>
      <StartAgainDialog
        open={startingAgain}
        onClose={() => setStartingAgain(false)}
        kind={copyWaiting ? 'missing-copy' : 'missing'}
      />
    </LockScreen>
  );
}

/**
 * The password or recovery key was right, but the records file is damaged.
 * Nothing is opened. A restore chosen here that did not finish at this
 * start (the shell's report says so) is said, with what to do: it is still
 * waiting, so Try again makes another attempt, or it can be cancelled.
 */
function Damaged({ extras }: { extras: GateExtras }) {
  const restore = useFailedRestore();
  return (
    <LockScreen title={WORDS.damagedRecords.title}>
      {/* A restore that was tried may have written the file's log into it: then only "not opened" is said. */}
      <p>{restore.failed === null ? WORDS.damagedRecords.line : WORDS.damagedRecords.lineAfterRestore}</p>
      <FailedRestore restore={restore} />
      <p>
        {WORDS.damagedRecords.restoreLine}
        <More label="More about restoring">{WORDS.damagedRecords.restoreMore}</More>
      </p>
      {extras.restore}
      <div className="actions lock-gate-actions">
        <TryAgain />
        {extras.support}
      </div>
    </LockScreen>
  );
}

/** A restore chosen on these screens that did not go in at this start, as the shell's report says. */
type Failed = { outcome: Extract<RestoreOutcome, { outcome: 'failed' }>; waiting: boolean; cancelled: boolean };

/**
 * The restore that was tried at this start and failed, if any, from the
 * shell's report (which only reads: the records are not opened or changed
 * by it), and "Cancel the restore", which removes only PIToolkit's copy of
 * the backup.
 */
function useFailedRestore() {
  const [failed, setFailed] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    getStartupReport()
      .then((report) => {
        if (!gone && report.restore?.outcome === 'failed') {
          setFailed({ outcome: report.restore, waiting: report.restorePending, cancelled: false });
        }
      })
      .catch(() => {
        // Without the report the screen says what it always did.
      });
    return () => {
      gone = true;
    };
  }, []);

  async function cancel(): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    try {
      await cancelRestore();
      setFailed((now) => (now ? { ...now, waiting: false, cancelled: true } : now));
      return true;
    } catch (error) {
      setProblem(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { failed, busy, problem, cancel };
}

/** "The backup you chose was not restored", what happened behind More, and while it waits, Cancel the restore. */
function FailedRestore({ restore, cancelled }: { restore: ReturnType<typeof useFailedRestore>; cancelled?: string }) {
  const { failed, busy, problem, cancel } = restore;
  if (failed === null) return null;
  return (
    <Callout tone="warning">
      <p>
        {WORDS.damagedRecords.restoreFailed}
        <More label={WORDS.damagedRecords.restoreFailedMore}>{failed.outcome.message}</More>
      </p>
      {failed.waiting && (
        <>
          <p>{WORDS.damagedRecords.stillWaiting}</p>
          <div className="actions">
            <Button onClick={() => void cancel()} busy={busy} busyLabel={WORDS.damagedRecords.cancellingRestore}>
              {WORDS.damagedRecords.cancelRestore}
            </Button>
          </div>
        </>
      )}
      {failed.cancelled && cancelled !== undefined && <p>{cancelled}</p>}
      {problem !== null && <p>{problem}</p>}
    </Callout>
  );
}

/**
 * A protected backup the PI chose on a PC whose records file is not there,
 * and which had no password, did not go in at the restart. It is still
 * waiting: Try again makes another attempt. Cancelling it sets aside the
 * backup's key file that came with it and restarts, so PIToolkit opens as
 * before, without a password.
 */
function RestoreNotPut({ support }: { support?: ReactNode }) {
  const restore = useFailedRestore();
  const [restartFailed, setRestartFailed] = useState(false);
  return (
    <LockScreen title={WORDS.restoreNotPut.title}>
      <p>
        {WORDS.restoreNotPut.line}
        {restore.failed !== null && (
          <More label={WORDS.damagedRecords.restoreFailedMore}>{restore.failed.outcome.message}</More>
        )}
      </p>
      <p>{WORDS.restoreNotPut.stillWaiting}</p>
      <div className="actions lock-gate-actions">
        <TryAgain />
        <Button
          onClick={() =>
            void restore.cancel().then((done) => {
              if (done) restartToSwitch().catch(() => setRestartFailed(true));
            })
          }
          busy={restore.busy}
          busyLabel={WORDS.damagedRecords.cancellingRestore}
        >
          {WORDS.damagedRecords.cancelRestore}
        </Button>
      </div>
      {support !== undefined && <div className="actions lock-gate-actions">{support}</div>}
      {restore.problem !== null && (
        <Callout tone="warning">
          <p>{restore.problem}</p>
        </Callout>
      )}
      {restartFailed && (
        <Callout tone="warning">
          <p>{WORDS.missing.notRestarted}</p>
        </Callout>
      )}
    </LockScreen>
  );
}

/**
 * For the start-up check's damaged-records screen: protected records whose
 * key file has vanished open with the recovery key. The shell tries the
 * typed key on the records; if it opens them, a new key file is written for
 * the new password and they open, as the recovery route does.
 */
export function RecoverDamagedRecords({ onUnlocked, onBack }: { onUnlocked: () => void; onBack: () => void }) {
  return <Recover keyFile="vanished" onUnlocked={onUnlocked} onBack={onBack} />;
}

function Recover({
  keyFile,
  restoreWaiting = false,
  support,
  onUnlocked,
  onBack,
}: {
  keyFile: RecoverKeyFile | 'vanished';
  restoreWaiting?: boolean;
  /** "Save a support file…", offered when the key cannot be told from damage. */
  support?: ReactNode;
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
  const [startingAgain, setStartingAgain] = useState(false);
  const [cannotTell, setCannotTell] = useState(false);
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
      setCannotTell(false);
      if (result.ok || result.problem === 'records-damaged' || result.problem === 'records-missing') {
        setTyped('');
        setPassword('');
        setAgain('');
        onUnlocked();
        return;
      }
      if (result.problem === 'password-too-short') {
        setProblem(WORDS.password.tooShort);
      } else if (result.problem === 'not-for-these-or-damaged') {
        setKeyError(WORDS.recover.notForTheseOrDamaged);
        setCannotTell(true);
        keyRef.current?.focus();
      } else {
        setKeyError(
          result.problem === 'not-a-recovery-key'
            ? WORDS.recover.notAKey
            : keyFile === 'vanished'
              ? WORDS.damaged.notForThese
              : WORDS.recover.notForThese,
        );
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
      {keyFile === 'vanished' && <p>{WORDS.damaged.line}</p>}
      {keyFile === 'newer' && <p>{WORDS.recover.newer}</p>}
      {(keyFile === 'missing' || keyFile === 'damaged') && (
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
              {keyFile === 'ok' ? WORDS.recover.back : WORDS.damaged.back}
            </button>
          )}
        </div>
        {cannotTell && (
          <div className="lock-start-again">
            <p className="hint">
              {keyFile === 'newer' ? WORDS.recover.cannotTellNewerLine : WORDS.recover.cannotTellLine}
              <More label="More about a damaged records file">{WORDS.recover.cannotTellMore}</More>
            </p>
            {support !== undefined && <div className="actions">{support}</div>}
          </div>
        )}
        {keyFile !== 'vanished' && (
        <div className="lock-start-again">
          <p className="hint">
            {WORDS.recover.lostBoth}
            <More label="More about losing both">{WORDS.recover.lostBothMore}</More>
          </p>
          <Button variant="ghost" onClick={() => setStartingAgain(true)} disabled={busy}>
            {WORDS.recover.startAgain}
          </Button>
        </div>
        )}
      </form>
      <StartAgainDialog open={startingAgain} onClose={() => setStartingAgain(false)} kind={restoreWaiting ? 'restore-waiting' : 'locked'} />
    </LockScreen>
  );
}

/**
 * Asks before setting the locked records aside, then restarts. Nothing is
 * deleted. On a failure the shell's message says what was changed, if
 * anything, and it is shown on its own. `kind` says what is set aside: the
 * locked records; the PI's own records, which are not protected, while a
 * protected backup waits to be restored onto them; or only the key file,
 * when the records file is missing (with the copy a change to the password
 * made of the records, when one is kept).
 */
function StartAgainDialog({
  open,
  onClose,
  kind,
}: {
  open: boolean;
  onClose: () => void;
  kind: 'locked' | 'restore-waiting' | 'missing' | 'missing-copy';
}) {
  const [notRestarted, setNotRestarted] = useState(false);
  if (notRestarted) {
    return (
      <LockScreenNote>
        <Callout tone="warning">
          <p>{WORDS.startAgain.notRestarted[kind]}</p>
        </Callout>
      </LockScreenNote>
    );
  }
  return (
    <ConfirmDialog
      open={open}
      title={WORDS.startAgain.title}
      confirmLabel={WORDS.startAgain.confirm}
      onConfirm={async () => {
        // The shell's message says what was changed, if anything.
        await startAgain();
        try {
          await restartToSwitch();
        } catch {
          setNotRestarted(true);
        }
      }}
      onClose={onClose}
    >
      <ul className="lock-list">
        <li>
          {kind === 'restore-waiting'
            ? WORDS.startAgain.keptOwn
            : kind === 'missing'
              ? WORDS.startAgain.keptMissing
              : kind === 'missing-copy'
                ? WORDS.startAgain.keptMissingCopy
                : WORDS.startAgain.kept}
        </li>
        <li>{WORDS.startAgain.restart}</li>
        <li>{WORDS.startAgain.backup}</li>
      </ul>
    </ConfirmDialog>
  );
}

function LockScreenNote({ children }: { children: ReactNode }) {
  return <div className="lock-note">{children}</div>;
}
