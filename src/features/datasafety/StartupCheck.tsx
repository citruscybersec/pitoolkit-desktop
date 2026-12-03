// The screens shown at start-up, before the app opens the records database:
// a restore that was just applied or failed, a database from a newer
// version, and "this version will change how records are stored".
//
// Rendered by the shell (src/app/App.tsx) instead of the app until
// `onReady` is called. For a new install or a database already at this
// version, `onReady` is called as soon as the check returns and nothing is
// shown.

import { useEffect, useState, type ReactNode } from 'react';

import { getDb } from '../../lib/db';
import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import {
  cancelRestore,
  copyDatabaseToFolder,
  finishRestore,
  getStartupReport,
  pickFolder,
  previewSimulation,
  putBackPreviousRecords,
  restartApp,
  type StartupReport,
} from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { LAST_BACKUP_AT, setSetting } from '../../lib/settings';
import { BrandMark, Button, Callout, Card, More } from '../../ui';
import { LOCK_WORDS, RecoverDamagedRecords, useKnownLockStatus } from '../lock';
import { GateSupportFile } from './GateSupportFile';
import { RestoreFromBackup } from './RestoreControls';
import { startupStep, type StartupStep } from './startup';

export function StartupCheck({ onReady }: { onReady: () => void }) {
  const [report, setReport] = useState<StartupReport | null>(null);
  const [restoreSeen, setRestoreSeen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const lock = useKnownLockStatus();

  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    // Nothing has opened the database yet, so the check may let SQLite
    // finish a write that was cut off, as it would on opening the file.
    getStartupReport({ recover: true })
      .then((found) => {
        if (!cancelled) setReport(found);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      })
      .catch((error: unknown) => {
        // The check is a safety net, not a gate that can lock the PI out: if
        // it cannot run, start as before. The database layer itself refuses
        // a database from a newer version without changing it.
        console.error('The start-up check could not run:', error);
        if (!cancelled) onReady();
      });
    return () => {
      cancelled = true;
    };
  }, [onReady, attempt]);

  const step: StartupStep | null = report ? startupStep(report, restoreSeen) : null;

  useEffect(() => {
    if (step?.kind === 'carry-on') onReady();
  }, [step?.kind, onReady]);

  if (report === null || step === null || step.kind === 'carry-on') return null;

  switch (step.kind) {
    case 'restored':
      return (
        <GateScreen title="Your records were restored">
          <p>
            PIToolkit now holds the records from the backup <span className="path">{step.outcome.backup}</span>. That file
            has not been changed.
          </p>
          {step.outcome.keptAs ? (
            <p>
              The records that were in PIToolkit before the restore were kept in the file{' '}
              <span className="path">{step.outcome.keptAs}</span>, in <span className="path">{step.outcome.folder}</span>.
              To go back to them, use Settings › Storage, under Kept before a restore.
            </p>
          ) : (
            <p>There were no records in PIToolkit before, so nothing needed to be kept.</p>
          )}
          <p>Case folders and the files in them were not touched.</p>
          {step.willUpdate && (
            <p>
              The backup was made by an older version of PIToolkit, so it will now be brought up to date. The backup file
              stays as it was.
            </p>
          )}
          <div className="actions">
            <Button variant="primary" onClick={() => setRestoreSeen(true)}>
              Continue
            </Button>
          </div>
        </GateScreen>
      );
    case 'unfinished':
      return (
        <Unfinished
          step={step}
          folder={report.folder}
          onReport={(next) => {
            setRestoreSeen(false);
            setReport(next);
          }}
        />
      );
    case 'restore-failed':
      return <RestoreFailed step={step} onDone={() => setRestoreSeen(true)} />;
    case 'newer':
      return (
        <GateScreen title="This version of PIToolkit is too old for your records">
          <p>
            Your records were last used by a newer version of PIToolkit, which changed how they are stored. This version
            cannot read them safely, so it has not opened or changed them.
          </p>
          <p>Install the latest version of PIToolkit, then open it again. Your records will be there.</p>
          <p className="hint">
            Records format {step.version}; this version understands up to format {step.appVersion}. The records file is in{' '}
            <span className="path">{report.folder}</span>.
          </p>
        </GateScreen>
      );
    case 'changed':
      return (
        <GateScreen title="PIToolkit cannot open your records">
          <p>
            Your records were changed by a different build of PIToolkit, and this version cannot use them safely. It has not
            opened or changed them.
          </p>
          <p>Install the latest version of PIToolkit. If this screen still appears, ask for help and give them this message.</p>
          <p className="hint">
            Records step {step.version} does not match this version. The records file is in{' '}
            <span className="path">{report.folder}</span>.
          </p>
        </GateScreen>
      );
    case 'unreadable':
      if (recovering) {
        return (
          <RecoverDamagedRecords
            onUnlocked={() => {
              setRecovering(false);
              setAttempt((n) => n + 1);
            }}
            onBack={() => setRecovering(false)}
          />
        );
      }
      return (
        <GateScreen title="PIToolkit cannot read your records">
          <p>{step.message}</p>
          <p>
            Nothing has been opened, deleted or replaced. Another program, such as a backup or antivirus program, may be
            using the file: wait a minute, then choose Try again.
          </p>
          <p>
            If it still cannot be read, save a support file for whoever helps you with PIToolkit, or restore a backup.
            PIToolkit keeps the file it cannot read, under a new name, beside the restored one.
          </p>
          <p className="hint">
            The records file is <span className="path">pitoolkit.db</span> in <span className="path">{report.folder}</span>.
          </p>
          <div className="actions">
            <Button variant="primary" onClick={() => setAttempt((n) => n + 1)} busy={checking} busyLabel="Checking…">
              Try again
            </Button>
            <GateSupportFile />
          </div>
          <RestoreFromBackup />
          {lock !== null && lock.state === 'off' && (
            <p className="hint">
              <More label={LOCK_WORDS.damaged.otherWays}>
                {LOCK_WORDS.damaged.otherWaysLine}{' '}
                <button type="button" className="link" onClick={() => setRecovering(true)}>
                  {LOCK_WORDS.damaged.link}
                </button>
              </More>
            </p>
          )}
        </GateScreen>
      );
    case 'older':
      return <Upgrade step={step} onReady={onReady} />;
  }
}

function GateScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="datasafety-gate">
      {!insideApp && (
        <p className="callout callout-info" role="status">
          Preview mode.{previewSimulation() ? ` Simulating "${previewSimulation()}".` : ''} Nothing here touches a real
          records file.
        </p>
      )}
      <Card className="datasafety-gate-card">
        <div className="wordmark datasafety-wordmark">
          <BrandMark />
          PIToolkit
        </div>
        <h1>{title}</h1>
        {children}
      </Card>
    </main>
  );
}

/**
 * A restore stopped part-way: the records are in a kept file, in the restored
 * copy, or both, and not in place. Only actions that end with records in
 * place are offered.
 */
function Unfinished({
  step,
  folder,
  onReport,
}: {
  step: Extract<StartupStep, { kind: 'unfinished' }>;
  folder: string;
  onReport: (report: StartupReport) => void;
}) {
  const [busy, setBusy] = useState<'finish' | 'put-back' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { kept, canFinish } = step.unfinished;

  async function run(which: 'finish' | 'put-back') {
    setProblem(null);
    setBusy(which);
    try {
      onReport(which === 'finish' ? await finishRestore() : await putBackPreviousRecords());
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <GateScreen title="The restore did not finish">
      <p>
        PIToolkit stopped part-way through restoring a backup, so your records are not in their usual place yet. Nothing
        has been deleted.
      </p>
      <ul className="datasafety-list">
        {kept !== null && (
          <li>
            The records you had before the restore are safe in the file <span className="path">{kept}</span>, in{' '}
            <span className="path">{folder}</span>.
          </li>
        )}
        {canFinish && <li>The records from the backup are ready to be put in place.</li>}
      </ul>
      <p>
        PIToolkit will not open until one of the choices below is done, so that it does not start with no records.
        {canFinish && kept !== null
          ? ' Finish the restore to carry on with the backup, or put back the records you had before. The backup file itself is not changed either way, so you can restore it again later from Settings.'
          : canFinish
            ? ' Finish the restore to put the backup in place.'
            : ' Put back the records you had before.'}
      </p>
      {step.failure !== null && <p className="hint">What happened: {step.failure}</p>}
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <div className="actions">
        {canFinish && (
          <Button variant="primary" onClick={() => void run('finish')} busy={busy === 'finish'} busyLabel="Finishing…" disabled={busy !== null}>
            Finish the restore
          </Button>
        )}
        {kept !== null && (
          <Button
            variant={canFinish ? 'secondary' : 'primary'}
            onClick={() => void run('put-back')}
            busy={busy === 'put-back'}
            busyLabel="Putting them back…"
            disabled={busy !== null}
          >
            Put back my previous records
          </Button>
        )}
        <GateSupportFile />
      </div>
    </GateScreen>
  );
}

function RestoreFailed({ step, onDone }: { step: Extract<StartupStep, { kind: 'restore-failed' }>; onDone: () => void }) {
  const [busy, setBusy] = useState<'restart' | 'cancel' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(which: 'restart' | 'cancel') {
    setProblem(null);
    setBusy(which);
    try {
      if (which === 'restart') {
        await restartApp();
      } else {
        await cancelRestore();
        onDone();
      }
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <GateScreen title="The restore did not happen">
      <p>{step.outcome.message}</p>
      <p>
        The backup you chose, <span className="path">{step.outcome.backup}</span>, has not been changed.
      </p>
      {step.pending ? (
        <p>
          Try again restarts PIToolkit and makes another attempt. Cancel the restore to carry on with the records you have
          now.
        </p>
      ) : null}
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <div className="actions">
        {step.pending ? (
          <>
            <Button variant="primary" onClick={() => void run('restart')} busy={busy === 'restart'} busyLabel="Restarting…" disabled={busy !== null}>
              Try again
            </Button>
            <Button onClick={() => void run('cancel')} busy={busy === 'cancel'} busyLabel="Cancelling…" disabled={busy !== null}>
              Cancel the restore
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={onDone}>
            Continue
          </Button>
        )}
      </div>
    </GateScreen>
  );
}

/** Opens the database, which brings it up to date. In preview, `?simulate=upgrade-failed` makes it fail. */
function openAndUpdate(): Promise<unknown> {
  if (previewSimulation() === 'upgrade-failed') {
    return Promise.reject(new Error('Simulated: migration 3 could not be applied.'));
  }
  return getDb();
}

function Upgrade({ step, onReady }: { step: Extract<StartupStep, { kind: 'older' }>; onReady: () => void }) {
  const [phase, setPhase] = useState<'ask' | 'updating' | 'failed'>(step.ask ? 'ask' : 'updating');
  const [failure, setFailure] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [copyProblem, setCopyProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState<{ path: string; at: Date } | null>(null);
  const [restartProblem, setRestartProblem] = useState<string | null>(null);

  useEffect(() => {
    if (phase !== 'updating') return;
    let cancelled = false;
    openAndUpdate()
      .then(async () => {
        if (copied) {
          // The copy made on this screen is a backup: record it as one.
          await setSetting(LAST_BACKUP_AT, copied.at.toISOString()).catch((error: unknown) => {
            console.error('The time of the backup could not be recorded:', error);
          });
        }
        if (!cancelled) onReady();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFailure(errorMessage(error));
        setPhase('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [phase, copied, onReady]);

  async function backUpFirst() {
    setCopyProblem(null);
    setCopying(true);
    try {
      const folder = await pickFolder('Choose where to save a copy of your records');
      if (folder === null) return;
      const refused = await appFolderRefusal(folder);
      if (refused) {
        setCopyProblem(`The copy was not saved. ${refused}`);
        return;
      }
      const saved = await copyDatabaseToFolder(folder);
      setCopied({ path: saved.path, at: new Date() });
    } catch (error) {
      setCopyProblem(errorMessage(error));
    } finally {
      setCopying(false);
    }
  }

  async function restart() {
    setRestartProblem(null);
    try {
      await restartApp();
    } catch (error) {
      setRestartProblem(errorMessage(error));
    }
  }

  if (phase === 'failed') {
    return (
      <GateScreen title="Your records could not be brought up to date">
        <p>PIToolkit stopped while changing how your records are stored. {failure}</p>
        <p>No record is left half-changed: changes that finished are kept, and the one that failed was undone.</p>
        {copied && (
          <p>
            The copy you made before starting is <span className="path">{copied.path}</span>.
          </p>
        )}
        <p>
          Close PIToolkit and open it again to try once more. If it fails again, install the latest version, or ask for
          help and give them this message.
        </p>
        {restartProblem !== null && (
          <Callout tone="warning">
            <p>{restartProblem}</p>
          </Callout>
        )}
        <div className="actions">
          <Button variant="primary" onClick={() => void restart()}>
            Close and open again
          </Button>
        </div>
      </GateScreen>
    );
  }

  if (phase === 'updating') {
    return (
      <GateScreen title="Bringing your records up to date…">
        <p>This usually takes a few seconds. Do not close PIToolkit.</p>
      </GateScreen>
    );
  }

  return (
    <GateScreen title="This version will change how your records are stored">
      <p>
        When you continue, PIToolkit updates how your records are stored (from format {step.version} to{' '}
        {step.appVersion}). Your cases, contacts and everything else stay as they are, but the older version can no longer
        open them.
      </p>
      <p>
        To keep a copy from before the update, choose Back up first and pick a folder, ideally on the network drive.
        PIToolkit makes this copy only if you ask.
      </p>
      <p className="hint">Saving the copy never replaces a file that is already in the folder.</p>
      {copyProblem !== null && (
        <Callout tone="warning">
          <p>{copyProblem}</p>
        </Callout>
      )}
      {copied && (
        <Callout>
          <p>
            {insideApp ? (
              <>
                A copy of your records was saved as <span className="path">{copied.path}</span>.
              </>
            ) : (
              <>Preview mode cannot write a file, so no copy was saved. In the installed app the copy is saved now.</>
            )}
          </p>
        </Callout>
      )}
      <div className="actions">
        <Button onClick={() => void backUpFirst()} busy={copying} busyLabel="Saving a copy…">
          {copied ? 'Back up again…' : 'Back up first…'}
        </Button>
        <Button variant="primary" onClick={() => setPhase('updating')} disabled={copying}>
          Continue
        </Button>
      </div>
    </GateScreen>
  );
}
