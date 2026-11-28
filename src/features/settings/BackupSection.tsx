import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatTimestamp } from '../../lib/format';
import { pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { Badge, Button, Callout, Card, More } from '../../ui';
import { RestoreControls } from '../datasafety';
import { backupAgeMs, isBackupStale, runBackup, type BackupResult } from './backup';
import { loadBackupSettings, saveBackupFolder, type BackupSettings } from './repo';

export function BackupSection() {
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<BackupResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  /** Why the saved folder should not be used: it is one of the app's own folders. */
  const [folderRefusal, setFolderRefusal] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await loadBackupSettings();
      setSettings(loaded);
      setFolderRefusal(await appFolderRefusal(loaded.folder));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function chooseFolder() {
    setProblem(null);
    setSaving(true);
    try {
      const chosen = await pickFolder('Choose where backups are kept', settings?.folder || undefined);
      if (chosen === null) return;
      await saveBackupFolder(chosen);
      setResult(null);
      await load();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function backUpNow() {
    setProblem(null);
    setResult(null);
    setBackingUp(true);
    try {
      setResult(await runBackup());
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBackingUp(false);
      await load();
    }
  }

  const now = new Date();
  const folder = settings?.folder ?? '';
  const lastAt = settings?.lastBackupAt ?? null;
  const ageMs = backupAgeMs(lastAt, now);
  const lastText = ageMs === null ? null : formatTimestamp(Date.parse(lastAt ?? ''));

  let warning: ReactNode = null;
  if (settings !== null) {
    if (folder === '') {
      warning = (
        <>
          No backup folder is set, so your records are only on this computer.
          <More>If this computer is lost or broken, your records go with it. Choose a folder, ideally on the network drive.</More>
        </>
      );
    } else if (isBackupStale(lastAt, now)) {
      warning =
        lastText === null ? (
          'No backup has been made yet. Choose Back up now.'
        ) : (
          <>
            The last backup is more than 7 days old. Choose Back up now.
            <More>If the backup folder is on the network drive, check that the drive is connected first.</More>
          </>
        );
    }
  }

  return (
    <section aria-labelledby="settings-backup-heading" className="settings-section">
      <h2 id="settings-backup-heading">Backup</h2>
      <Card className="settings-backup">
        <p>
          A backup copies your records, not your case files, to a folder you choose.
          <More label="More about backup copies">
            Your records are kept on this computer. Keep backups on the network drive if you can, so they survive if this
            computer is lost. Case files stay in each case&rsquo;s folder.
          </More>
        </p>

        {loadError !== null && (
          <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
            <p>Your backup settings could not be loaded. {loadError}</p>
          </Callout>
        )}

        {warning !== null && (
          <Callout tone="warning">
            <p>{warning}</p>
          </Callout>
        )}

        {settings !== null && (
          <>
            <div className="settings-folder">
              <div>
                <span className="caps">Backup folder</span>
                <p className={folder ? 'path' : 'muted'}>{folder || 'Not set'}</p>
              </div>
              <Button onClick={() => void chooseFolder()} busy={saving} busyLabel="Saving…">
                {folder ? 'Change folder…' : 'Choose folder…'}
              </Button>
            </div>
            {folderRefusal !== null && (
              <Callout tone="warning">
                <p>Backups made here are not safe. {folderRefusal}</p>
              </Callout>
            )}

            <div>
              <span className="caps">Last backup</span>
              <p>
                {lastText === null ? (
                  <Badge tone="warning">None yet</Badge>
                ) : (
                  <>
                    {lastText}{' '}
                    {/* The path of that backup is not stored, and the folder may have been changed since. */}
                    <span className="muted">(saved in the backup folder that was chosen at that time)</span>
                  </>
                )}
              </p>
            </div>
          </>
        )}

        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        {result !== null && (
          <Callout>
            {result.inMemoryOnly ? (
              <p>
                Preview mode cannot write a real backup. A copy was made in memory only, and no file was saved to
                the folder. In the installed app this writes <span className="path">{result.fileName}</span>.
              </p>
            ) : (
              <p>
                Backup saved as <span className="path">{result.path}</span>.
              </p>
            )}
          </Callout>
        )}

        <div className="actions">
          <Button
            variant="primary"
            onClick={() => void backUpNow()}
            busy={backingUp}
            busyLabel="Backing up…"
            disabled={settings === null || folder === ''}
          >
            Back up now
          </Button>
        </div>

        <p className="hint">
          Backups are made only when you choose Back up now.
          <More label="More about old backups">
            PIToolkit never deletes old backups, so they build up
            {folder !== '' ? (
              <>
                {' '}
                in <span className="path">{folder}</span>
              </>
            ) : null}
            . Delete old ones in File Explorer when you no longer need them.
          </More>
        </p>

        <RestoreControls />
      </Card>
    </section>
  );
}
