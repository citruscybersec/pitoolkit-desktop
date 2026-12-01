// Settings › Storage › Password, and the one line the Backup part shows while
// protection is on. Neither shows when protection is not available.

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { listKeptDatabases, openFolder } from '../../lib/files';
import {
  changePassword,
  restartToSwitch,
  showRecoveryKey,
  stopProtecting,
  unprotectedCopy,
  type RecoveryKey,
  type UnprotectedCopies,
} from '../../lib/lock';
import { Badge, Button, Callout, Card, Dialog, More } from '../../ui';
import { PasswordField } from './Fields';
import { DeleteCopyDialog } from './Notice';
import { newPasswordErrors, ProtectDialog, RESTART_WAIT_MS, type BackUpNow } from './ProtectDialog';
import { RecoveryKeyView } from './RecoveryKeyView';
import { useLockStatus } from './useLockStatus';
import { WORDS } from './words';

export function PasswordSection({ backUp }: { backUp?: BackUpNow }) {
  const status = useLockStatus();
  const [dialog, setDialog] = useState<'protect' | 'change' | 'show' | 'stop' | 'delete' | null>(null);
  const [copies, setCopies] = useState<UnprotectedCopies>({ kept: false, others: 0 });
  const [changed, setChanged] = useState(false);
  const [folderProblem, setFolderProblem] = useState<string | null>(null);

  const on = status?.state === 'unlocked';
  const loadCopy = useCallback(async () => {
    if (!on) return setCopies({ kept: false, others: 0 });
    setCopies(await unprotectedCopy().catch(() => ({ kept: false, others: 0 })));
  }, [on]);
  const kept = copies.kept;

  async function openKeptFolder() {
    setFolderProblem(null);
    try {
      await openFolder((await listKeptDatabases()).folder);
    } catch (error) {
      setFolderProblem(errorMessage(error));
    }
  }

  useEffect(() => {
    void loadCopy();
  }, [loadCopy]);

  if (status === null || (status.state !== 'off' && status.state !== 'unlocked')) return null;

  return (
    <section aria-labelledby="lock-settings-heading" className="settings-part">
      <h3 id="lock-settings-heading">{WORDS.settings.heading}</h3>
      <Card className="lock-settings">
        {on ? (
          <>
            <p>
              <Badge tone="success">{WORDS.settings.on}</Badge>{' '}
              {status.keyId && (
                <span className="muted">
                  {WORDS.settings.keyId} <span className="lock-mono">{status.keyId}</span>
                </span>
              )}
            </p>
            <div className="actions">
              <Button onClick={() => (setChanged(false), setDialog('change'))}>{WORDS.settings.change}</Button>
              <Button onClick={() => setDialog('show')}>{WORDS.settings.show}</Button>
              <Button variant="ghost" onClick={() => setDialog('stop')}>
                {WORDS.settings.stop}
              </Button>
            </div>
            {changed && (
              <Callout>
                <p>{WORDS.change.done}</p>
              </Callout>
            )}
            {kept && (
              <div className="lock-settings-copy">
                <p>
                  {WORDS.settings.copyLine}
                  <More label="More about the unprotected copy">{WORDS.after.copyMore}</More>
                </p>
                <Button onClick={() => setDialog('delete')}>{WORDS.settings.deleteCopy}</Button>
              </div>
            )}
            {copies.others > 0 && (
              <div className="lock-settings-copy">
                <p className="hint">
                  {WORDS.settings.othersLine}
                  <More label="More about kept copies">{WORDS.settings.othersMore}</More>
                </p>
                <Button variant="ghost" onClick={() => void openKeptFolder()}>
                  {WORDS.settings.openFolder}
                </Button>
                {folderProblem !== null && (
                  <Callout tone="warning">
                    <p>{folderProblem}</p>
                  </Callout>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="lock-settings-row">
            <p>
              {WORDS.settings.offLine}
              <More label="More about what is protected">{WORDS.what.more}</More>
            </p>
            <Button onClick={() => setDialog('protect')}>{WORDS.settings.set}</Button>
          </div>
        )}
      </Card>
      <ProtectDialog open={dialog === 'protect'} onClose={() => setDialog(null)} backUp={backUp} />
      <ChangePasswordDialog
        open={dialog === 'change'}
        onClose={() => setDialog(null)}
        onChanged={() => {
          setChanged(true);
          setDialog(null);
        }}
      />
      <ShowKeyDialog open={dialog === 'show'} onClose={() => setDialog(null)} />
      <StopDialog open={dialog === 'stop'} onClose={() => setDialog(null)} />
      <DeleteCopyDialog
        open={dialog === 'delete'}
        fileName={copies.fileName}
        onClose={() => setDialog(null)}
        onDeleted={() => void loadCopy()}
      />
    </section>
  );
}

/** For Settings › Backup: one line while protection is on. */
export function BackupProtectedLine() {
  const status = useLockStatus();
  if (status?.state !== 'unlocked') return null;
  return (
    <p className="hint">
      {WORDS.settings.backupLine}
      <More label="More about protected backups">{WORDS.settings.backupMore}</More>
    </p>
  );
}

function ChangePasswordDialog({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [tried, setTried] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCurrent('');
    setPassword('');
    setAgain('');
    setTried(false);
    setWrong(false);
    setProblem(null);
  }, [open]);

  const errors = tried ? newPasswordErrors(password, again) : { password: null, again: null };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    setProblem(null);
    setWrong(false);
    const found = newPasswordErrors(password, again);
    if (current === '') {
      first.current?.focus();
      return;
    }
    if (found.password || found.again) return;
    setBusy(true);
    try {
      const result = await changePassword(current, password);
      if (result.ok) {
        onChanged();
      } else if (result.problem === 'wrong-password') {
        setWrong(true);
        first.current?.focus();
      } else {
        setProblem(WORDS.password.tooShort);
      }
    } catch (error) {
      setProblem(`Your password was not changed. ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={WORDS.change.title}
      size="small"
      initialFocus={first}
      footer={
        <>
          <Button variant="primary" type="submit" form="lock-change-form" busy={busy} busyLabel={WORDS.change.busy}>
            {WORDS.change.confirm}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="lock-change-form" className="form lock-form" onSubmit={(event) => void submit(event)} noValidate>
        <PasswordField
          label={WORDS.change.current}
          value={current}
          onChange={(value) => (setCurrent(value), setWrong(false))}
          error={wrong ? WORDS.change.wrong : null}
          purpose="current-password"
          inputRef={first}
          disabled={busy}
        />
        <PasswordField
          label={WORDS.change.newLabel}
          value={password}
          onChange={setPassword}
          hint={WORDS.password.hint}
          error={errors.password}
          disabled={busy}
        />
        <PasswordField label={WORDS.change.againLabel} value={again} onChange={setAgain} error={errors.again} disabled={busy} />
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
      </form>
    </Dialog>
  );
}

function ShowKeyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [key, setKey] = useState<RecoveryKey | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPassword('');
    setWrong(false);
    setProblem(null);
    setKey(null);
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    setWrong(false);
    if (password === '') {
      first.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await showRecoveryKey(password);
      if (result.ok && result.key) {
        setPassword('');
        setKey(result.key);
      } else {
        setWrong(true);
        first.current?.focus();
      }
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    setKey(null);
    setPassword('');
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={key ? WORDS.protect.keyTitle : WORDS.show.title}
      size={key ? 'large' : 'small'}
      initialFocus={first}
      footer={
        key ? (
          <Button variant="primary" onClick={close}>
            {WORDS.show.close}
          </Button>
        ) : (
          <>
            <Button variant="primary" type="submit" form="lock-show-form" busy={busy} busyLabel={WORDS.show.busy}>
              {WORDS.show.confirm}
            </Button>
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
          </>
        )
      }
    >
      {key ? (
        <>
          <p>{WORDS.protect.keyLine}</p>
          <RecoveryKeyView recoveryKey={key} />
        </>
      ) : (
        <form id="lock-show-form" className="form lock-form" onSubmit={(event) => void submit(event)} noValidate>
          <p>{WORDS.show.line}</p>
          <PasswordField
            label={WORDS.unlock.label}
            value={password}
            onChange={(value) => (setPassword(value), setWrong(false))}
            error={wrong ? WORDS.show.wrong : null}
            purpose="current-password"
            inputRef={first}
            disabled={busy}
          />
          {problem !== null && (
            <Callout tone="warning">
              <p>{problem}</p>
            </Callout>
          )}
        </form>
      )}
    </Dialog>
  );
}

function StopDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [phase, setPhase] = useState<'ask' | 'restarting' | 'not-restarted'>('ask');
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPassword('');
    setWrong(false);
    setProblem(null);
    setPhase('ask');
  }, [open]);

  useEffect(() => {
    if (phase !== 'restarting') return;
    const timer = setTimeout(() => setPhase('not-restarted'), RESTART_WAIT_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    setWrong(false);
    if (password === '') {
      first.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await stopProtecting(password);
      if (!result.ok) {
        setWrong(true);
        first.current?.focus();
        return;
      }
    } catch (error) {
      // The shell's message says what happened and what was changed, if anything.
      setProblem(errorMessage(error));
      return;
    } finally {
      setBusy(false);
    }
    setPassword('');
    setPhase('restarting');
    try {
      await restartToSwitch();
    } catch {
      setPhase('not-restarted');
    }
  }

  const close = () => {
    if (phase === 'restarting') return;
    setPassword('');
    onClose();
  };

  if (phase !== 'ask') {
    return (
      <Dialog
        open={open}
        onClose={close}
        title={phase === 'restarting' ? WORDS.protect.restarting : WORDS.protect.notRestartedTitle}
        size="small"
        footer={
          phase === 'not-restarted' ? (
            <Button variant="primary" onClick={close}>
              Close
            </Button>
          ) : undefined
        }
      >
        <p>{phase === 'restarting' ? WORDS.after.offLine : WORDS.stop.notRestarted}</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={WORDS.stop.title}
      size="small"
      initialFocus={first}
      footer={
        <>
          <Button variant="danger" type="submit" form="lock-stop-form" busy={busy} busyLabel={WORDS.stop.busy}>
            {WORDS.stop.confirm}
          </Button>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="lock-stop-form" className="form lock-form" onSubmit={(event) => void submit(event)} noValidate>
        <p>
          {WORDS.stop.line}
          <More label="More about backups made with the password">{WORDS.stop.more}</More>
        </p>
        <PasswordField
          label={WORDS.stop.label}
          value={password}
          onChange={(value) => (setPassword(value), setWrong(false))}
          error={wrong ? WORDS.stop.wrong : null}
          purpose="current-password"
          inputRef={first}
          disabled={busy}
        />
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
      </form>
    </Dialog>
  );
}
