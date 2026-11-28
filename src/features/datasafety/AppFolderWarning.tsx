// Settings, at the top: says when case folders or the backup folder are kept
// inside PIToolkit's own folders, and how to fix it. Nothing is moved.

import { useCallback, useEffect, useState } from 'react';

import { subscribeToSettingChanges } from '../../lib/settings';
import { subscribeToCaseChanges } from '../../shared/cases';
import { Callout } from '../../ui';
import { checkInAppFolders, describeInAppFolders, subscribeToLocationChanges, type InAppFolders } from './appFolderState';
import { LOCATION_CHANGE_HEADING, scrollToHeading } from './scroll';

export function AppFolderWarning() {
  const [state, setState] = useState<{ found: InAppFolders; program: string | null } | null>(null);

  const check = useCallback(async () => {
    try {
      setState(await checkInAppFolders());
    } catch {
      // The records could not be read; the sections below say so.
      setState(null);
    }
  }, []);

  useEffect(() => {
    void check();
    const again = () => void check();
    const unsubscribe = [subscribeToLocationChanges(again), subscribeToSettingChanges(again), subscribeToCaseChanges(again)];
    return () => unsubscribe.forEach((stop) => stop());
  }, [check]);

  if (state === null) return null;
  const { found, program } = state;
  const many = found.cases + (found.newCaseLocation ? 1 : 0) + (found.backupFolder ? 1 : 0) > 1;
  const where = found.allInProgram ? 'the folder PIToolkit itself is installed in' : 'PIToolkit’s own folders';

  return (
    <div className="datasafety-appfolders">
      <Callout tone="warning">
        <p>
          <strong>
            {capitalise(describeInAppFolders(found))} {many ? 'are' : 'is'} inside {where}.
          </strong>{' '}
          Anything kept there can be removed when PIToolkit is updated or uninstalled.
          {found.allInProgram && program !== null && (
            <>
              {' '}
              PIToolkit is installed in <span className="path">{program}</span>.
            </>
          )}
        </p>
        <p>To keep your files safe:</p>
        <ol>
          <li>
            Close any files you have open from there. In File Explorer, move {many ? 'these folders' : 'this folder'} to your
            Documents folder or to the network drive.
          </li>
          {found.cases > 0 && (
            <li>
              Then, under Case folders,{' '}
              <button type="button" className="link" onClick={() => scrollToHeading(LOCATION_CHANGE_HEADING)}>
                use “Change the location of several cases”
              </button>{' '}
              and choose the old place and the new one.
            </li>
          )}
          {found.newCaseLocation && (
            <li>
              Under Defaults, choose the new place for new case folders.{' '}
              <button type="button" className="link" onClick={() => scrollToHeading('settings-defaults-heading')}>
                Go to Defaults
              </button>
            </li>
          )}
          {found.backupFolder && (
            <li>
              Under Backup, choose the new backup folder.{' '}
              <button type="button" className="link" onClick={() => scrollToHeading('settings-backup-heading')}>
                Go to Backup
              </button>
            </li>
          )}
        </ol>
        <p>PIToolkit does not move or copy any files itself.</p>
      </Callout>
    </div>
  );
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
