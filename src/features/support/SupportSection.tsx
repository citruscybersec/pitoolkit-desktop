// Settings › Support: the support file and the log folder.

import { useState } from 'react';

import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { openFolder } from '../../lib/files';
import { SUPPORT_EMAIL } from '../../lib/problemReport';
import { Button, Callout, Card } from '../../ui';
import { ReportProblemButton } from './ReportProblem';
import { SupportFileButton } from './SupportFile';
import { logFolder } from './system';

export function SupportSection() {
  const [problem, setProblem] = useState<string | null>(null);

  async function openLogFolder() {
    setProblem(null);
    try {
      if (!insideApp) throw new Error('Preview mode has no log folder. In the installed app this opens it in File Explorer.');
      const folder = await logFolder();
      if (folder === null) throw new Error('The log folder could not be found. Close PIToolkit and open it again, then try again.');
      await openFolder(folder);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  return (
    <section aria-labelledby="settings-support-heading" className="settings-section">
      <h2 id="settings-support-heading">Support</h2>
      <Card className="support-card">
        <p>
          If something goes wrong, PIToolkit can save a support file for whoever helps you with it. It describes your setup
          and what the app did recently, without case titles, names, notes, or file and folder names. You see all of it
          before it is saved, and PIToolkit never sends it anywhere.
        </p>
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        <p>
          To report a problem, choose Report a problem: you save the support file, then PIToolkit opens your email
          program with a message to {SUPPORT_EMAIL}, and you attach the file. Reports are private.
        </p>
        <div className="actions">
          <ReportProblemButton variant="primary" />
          <SupportFileButton />
          <Button variant="ghost" onClick={() => void openLogFolder()}>
            Open the log folder
          </Button>
        </div>
        <p className="hint">
          The log is kept on this computer only, in up to five files of 1 MB each; the oldest is deleted when a new one is
          started.
        </p>
      </Card>
    </section>
  );
}
