// "Moving to a new computer": a plain guide, reached from Settings.

import { Card, PageHeader } from '../../ui';

export function MovingGuide() {
  return (
    <section className="narrow datasafety-guide">
      <PageHeader title="Moving to a new computer" back={{ to: '/settings', label: 'Settings' }} />
      <Card>
        <p>
          These steps take your records to the new computer. Case files stay in their folders, usually on the network
          drive.
        </p>
        <ol className="datasafety-steps">
          <li>
            <h2>Back up on the old computer</h2>
            <p>
              Open PIToolkit on the old computer, go to Settings › Storage and, under Backup, choose Back up now. Save the backup on the
              network drive or a USB stick, somewhere the new computer can reach. Do not add or change records on the old
              computer after this.
            </p>
            <p>
              If you use a password, a small key file is saved beside the backup, with the same name ending in .key. Keep the
              two files together.
            </p>
          </li>
          <li>
            <h2>Install PIToolkit on the new computer</h2>
            <p>Run the same setup file, or a newer one. Windows may warn you the first time; this is expected.</p>
          </li>
          <li>
            <h2>Restore the backup</h2>
            <p>
              On the new computer, open PIToolkit, go to Settings › Storage and, under Backup, choose Restore from a backup. Pick the backup
              file, check what it holds, and confirm. PIToolkit closes and opens again with your records.
            </p>
            <p>
              If the backup was made with a password, PIToolkit asks for that password first, or for the recovery key if the
              key file is not beside it. PIToolkit on the new computer is then protected by the same password.
            </p>
          </li>
          <li>
            <h2>Fix the case folder locations</h2>
            <p>
              If the network drive has a different letter or name on the new computer, the cases still point to the old
              one. In Settings › Storage, under Case folders, enter the old location and the new one, check the list of cases it will
              change, and confirm. For a single case, open it and use Change folder.
            </p>
          </li>
          <li>
            <h2>Check the settings</h2>
            <p>
              Go through Settings › Storage: where new case folders go, and where backups go. Under Case folders, choose
              Check folders: any folder that cannot be reached is listed there, the templates folder too.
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
