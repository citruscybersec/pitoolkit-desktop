import { useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { FIRST_START, FIRST_START_OPEN, setSetting } from '../../lib/settings';
import { Button, Callout, Card } from '../../ui';
import { UpdateSettings } from '../updates-app';

export function AboutSection() {
  return (
    <section aria-labelledby="settings-about-heading" className="settings-section">
      <h2 id="settings-about-heading">About</h2>
      <Card className="settings-about">
        <p>
          <strong>PIToolkit desktop</strong>, version {__APP_VERSION__}.{' '}
          <Link to="/whats-new" className="link">
            See what&rsquo;s new in each version
          </Link>
        </p>
        <p>Your records are kept on this computer. Case files are kept in each case&rsquo;s own folder.</p>
        <p>
          PIToolkit desktop is free and open source software, released under the MIT license.{' '}
          <Link to="/settings/licences" className="link">
            Licences
          </Link>
        </p>
        <RunGuideAgain />
        <UpdateSettings />
      </Card>
    </section>
  );
}

/**
 * Opens the first-start guide again. It only marks the guide as open; the
 * shell, which follows that setting, shows the guide in place of the app.
 */
function RunGuideAgain() {
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  async function open() {
    setProblem(null);
    setOpening(true);
    try {
      await setSetting(FIRST_START, FIRST_START_OPEN);
    } catch (error) {
      setProblem(`The set-up guide could not be opened. ${errorMessage(error)}`);
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      <div className="settings-folder">
        <p>The set-up guide asks for your details, where folders go and which sections you use.</p>
        <Button onClick={() => void open()} busy={opening} busyLabel="Opening…">
          Run the set-up guide again
        </Button>
      </div>
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
    </>
  );
}
