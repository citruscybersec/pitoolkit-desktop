// "Moving to a new computer": a plain guide, reached from Settings.

import { Card, PageHeader } from '../../ui';

export function MovingGuide() {
  return (
    <section className="narrow datasafety-guide">
      <PageHeader title="Moving to a new computer" back={{ to: '/settings', label: 'Settings' }} />
      <Card>
        <p>
          Your case records are in one file on this computer. Your case files are in their own folders, usually on the
          network drive, and do not move. These steps take the records to the new computer.
        </p>
        <ol className="datasafety-steps">
          <li>
            <h2>Back up on the old computer</h2>
            <p>
              Open PIToolkit on the old computer, go to Settings › Backup and choose Back up now. Save the backup on the
              network drive or a USB stick, somewhere the new computer can reach. Do not add or change records on the old
              computer after this.
            </p>
          </li>
          <li>
            <h2>Install PIToolkit on the new computer</h2>
            <p>Run the same installer, or a newer one. Windows may warn you the first time; this is expected.</p>
          </li>
          <li>
            <h2>Restore the backup</h2>
            <p>
              On the new computer, open PIToolkit, go to Settings › Backup and choose Restore from a backup. Pick the backup
              file, check what it holds, and confirm. PIToolkit closes and opens again with your records.
            </p>
          </li>
          <li>
            <h2>Fix the case folder locations</h2>
            <p>
              If the network drive has a different letter or name on the new computer, the cases still point to the old
              one. Under Settings › Case folders, enter the old location and the new one, check the list of cases it will
              change, and confirm. For a single case, open it and use Change folder.
            </p>
          </li>
          <li>
            <h2>Check the settings</h2>
            <p>
              Go through Settings: the backup folder, the templates folder and where new case folders are made. Any that
              cannot be reached are listed under Case folders.
            </p>
          </li>
          <li>
            <h2>Keep the old computer for now</h2>
            <p>
              Do not wipe or give away the old computer until you have opened a few cases on the new one, seen their files,
              and made a first backup there.
            </p>
          </li>
        </ol>
      </Card>
    </section>
  );
}
