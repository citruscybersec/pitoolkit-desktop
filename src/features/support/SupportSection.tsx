// Settings › Support: the support file and the log folder.

import { useState } from 'react';

import { insideApp } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { openFolder } from '../../lib/files';
import { SUPPORT_EMAIL } from '../../lib/problemReport';
import { Button, Callout, Card, More } from '../../ui';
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
          A support file helps whoever fixes a problem. It leaves out case titles, names, notes, and file and folder names.
          <More label="More about the support file">
            It describes your setup and what the app did recently. You see all of it before it is saved, and PIToolkit
            never sends it anywhere.
          </More>
        </p>
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        <p>
          Report a problem saves a support file and opens an email to {SUPPORT_EMAIL} for you to attach it.
          <More label="More about reporting a problem">
            Reports are private. Nothing is sent until you send the email from your own email program.
          </More>
        </p>
        <div className="actions">
          <ReportProblemButton variant="primary" />
          <SupportFileButton />
          <Button variant="ghost" onClick={() => void openLogFolder()}>
            Open the log folder
          </Button>
        </div>
        <p className="hint">
          The log stays on this computer.
          <More label="More about the log">
            It is kept in up to five files of 1 MB each; the oldest is deleted when a new one is started.
          </More>
        </p>
      </Card>
    </section>
  );
}
