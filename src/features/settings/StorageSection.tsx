// Settings › Storage, first in Settings: where new case folders go, the
// check of case folders, backups, the password and moving to a new
// computer. Each part is short: one line, the rest behind "More".
// `?section=<part>` (see `STORAGE_PARTS`) brings a part into view.

import { useEffect, useState } from 'react';

import { Link, useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { DEFAULT_PARENT_FOLDER, subscribeToSettingChanges } from '../../lib/settings';
import { storage, type StorageStatus } from '../../lib/storage';
import { Badge, Button, Callout, Card, More } from '../../ui';
import { CaseFoldersSection, MOVING_GUIDE_PATH } from '../datasafety';
import { PasswordSection } from '../lock';
import { caseFilesLabel, useStorageState } from '../storage';
import { BackupSection } from './BackupSection';
import { runBackup } from './backup';
import { CaseFolderLocationRow } from './FolderRows';
import { loadDefaults, saveCaseFolderLocation } from './repo';
import { STORAGE, STORAGE_PARTS, type StoragePart } from './storageWords';

export function StorageSection() {
  useScrollToAskedPart();
  return (
    <section aria-labelledby={STORAGE_PARTS.storage} className="settings-section settings-storage">
      <h2 id={STORAGE_PARTS.storage}>{STORAGE.heading}</h2>
      <p className="hint settings-storage-line">{STORAGE.line}</p>
      <CaseFilesPart />
      <CaseFoldersSection />
      <BackupSection />
      {/* After Backup: its "Back up now first" follows on from the part above it. */}
      <PasswordSection backUp={() => runBackup()} />
      <MovingPart />
    </section>
  );
}

/**
 * `?section=<part>` brings that part's heading into view and gives it the
 * keyboard focus. The parts above it load their own details and grow as they
 * do, so it is brought into view again once they have.
 */
function useScrollToAskedPart() {
  const asked = useRoute().query.get('section');
  useEffect(() => {
    if (asked === null || !(asked in STORAGE_PARTS)) return;
    const id = STORAGE_PARTS[asked as StoragePart];
    // Once Settings is left, a late timer does nothing.
    let left = false;
    const bring = () => {
      if (left) return;
      const heading = document.getElementById(id);
      if (!heading) return;
      heading.scrollIntoView({ block: 'start' });
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    };
    const timers = [0, 200, 700].map((ms) => setTimeout(bring, ms));
    return () => {
      left = true;
      timers.forEach(clearTimeout);
    };
  }, [asked]);
}

const STATUS_TONE: Record<StorageStatus, 'neutral' | 'success' | 'danger'> = {
  idle: 'neutral',
  unset: 'neutral',
  checking: 'neutral',
  connected: 'success',
  disconnected: 'danger',
};

/** Where new case folders go: the folder, whether it can be reached (as the sidebar's line says), and Change. Saved at once. */
function CaseFilesPart() {
  const [folder, setFolder] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const state = useStorageState();

  async function load() {
    try {
      setFolder((await loadDefaults()).values.parentFolder);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  // The folder can also be chosen in the sidebar's Case files dialog while
  // Settings is open. Nothing here waits to be saved, so the row follows it.
  useEffect(
    () =>
      subscribeToSettingChanges((key) => {
        if (key === DEFAULT_PARENT_FOLDER) void load();
      }),
    [],
  );

  async function change(chosen: string) {
    setProblem(null);
    setSaving(true);
    try {
      await saveCaseFolderLocation(chosen);
      setFolder(chosen.trim());
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const shownState = folder && state.status !== 'unset' && state.status !== 'idle';
  return (
    <section aria-labelledby={STORAGE_PARTS['case-files']} className="settings-part">
      <h3 id={STORAGE_PARTS['case-files']}>{STORAGE.caseFiles.heading}</h3>
      <Card className="settings-backup">
        <p>
          {STORAGE.caseFiles.line}
          <More label="More about case files">
            PIToolkit makes a folder for each new case in this folder, and keeps the case&rsquo;s files, emails and
            documents there, as ordinary files you can also open in File Explorer. Changing it affects only new cases:
            existing cases keep their folders, which you can check and change under Case folders, below.
          </More>
        </p>
        {loadError !== null && (
          <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
            <p>Where new case folders go could not be loaded. {loadError}</p>
          </Callout>
        )}
        {folder !== null && (
          <CaseFolderLocationRow
            folder={folder}
            label={STORAGE.caseFiles.label}
            busy={saving}
            offerStandard
            onChange={(chosen) => void change(chosen)}
          />
        )}
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        {shownState && (
          <div className="settings-folder-state" role="status">
            <Badge tone={STATUS_TONE[state.status]}>{caseFilesLabel(state.status)}</Badge>
            {(state.status === 'disconnected' || state.status === 'checking') && (
              <Button
                variant="ghost"
                onClick={() => void storage.check()}
                busy={state.status === 'checking'}
                busyLabel="Checking…"
              >
                Try again
              </Button>
            )}
          </div>
        )}
      </Card>
    </section>
  );
}

function MovingPart() {
  return (
    <section aria-labelledby={STORAGE_PARTS.moving} className="settings-part">
      <h3 id={STORAGE_PARTS.moving}>{STORAGE.moving.heading}</h3>
      <Card className="settings-backup">
        <p>
          {STORAGE.moving.line}{' '}
          <Link to={MOVING_GUIDE_PATH} className="link">
            {STORAGE.moving.link}
          </Link>
        </p>
      </Card>
    </section>
  );
}
