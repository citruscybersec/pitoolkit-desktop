// Settings, at the top: says when case folders or the backup folder are kept
// inside PIToolkit's own folders, and how to fix it. Nothing is moved.

import { useCallback, useEffect, useState } from 'react';

import { subscribeToSettingChanges } from '../../lib/settings';
import { subscribeToCaseChanges } from '../../shared/cases';
import { Callout, More } from '../../ui';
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

  return (
    <div className="datasafety-appfolders">
      <Callout tone="warning">
        <div>
          <strong>
            {many ? 'Some of your folders are' : 'One of your folders is'} inside{' '}
            {found.allInProgram ? 'PIToolkit’s own program folder' : 'PIToolkit’s own folders'}
          </strong>{' '}
          and could be lost when PIToolkit is updated or removed.
          <More block label="More about these folders">
            <p>
              {capitalise(describeInAppFolders(found))} {many ? 'are' : 'is'} there.
              {found.allInProgram && program !== null && (
                <>
                  {' '}
                  PIToolkit is installed in <span className="path">{program}</span>.
                </>
              )}{' '}
              PIToolkit does not move or copy any files itself. To move them:
            </p>
            <ol>
              <li>
                Close any files open from there. In File Explorer, move {many ? 'these folders' : 'this folder'} to your
                Documents folder or to the network drive.
              </li>
              {found.cases > 0 && (
                <li>
                  Under Case folders,{' '}
                  <button type="button" className="link" onClick={() => scrollToHeading(LOCATION_CHANGE_HEADING)}>
                    use “Change the location of several cases”
                  </button>{' '}
                  with the old place and the new one.
                </li>
              )}
              {found.newCaseLocation && (
                <li>
                  Under Case files, choose the new place for new case folders.{' '}
                  <button type="button" className="link" onClick={() => scrollToHeading('settings-case-files-heading')}>
                    Go to Case files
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
          </More>
        </div>
      </Callout>
    </div>
  );
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
