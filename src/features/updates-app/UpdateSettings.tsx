// Settings › About: "Check for updates", what the last check found, and
// whether to check when PIToolkit starts.

import { useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { Button, Callout, Checkbox } from '../../ui';
import { checkFailureText } from './logic';
import { getCheckAtStart, setCheckAtStart } from './repo';
import { updates, useUpdateState, type UpdateState, type UpdateStore } from './store';

function statusText(state: UpdateState): string | null {
  switch (state.phase) {
    case 'idle':
      return null;
    case 'checking':
      return 'Checking for updates…';
    case 'current':
      return `PIToolkit is up to date. Version ${__APP_VERSION__} is the newest.`;
    case 'check-failed':
      return null;
    case 'available':
      return state.hidden
        ? `Version ${state.update.version} is available. You chose to update later.`
        : `Version ${state.update.version} is available. The notice at the top of the screen has what changed and the button to update.`;
    case 'downloading':
      return `Downloading version ${state.update.version}. The notice at the top of the screen shows how far it has got.`;
    case 'ready':
      return `Version ${state.update.version} is downloaded and ready to install.`;
    case 'installing':
      return `PIToolkit is closing to install version ${state.update.version}.`;
    case 'failed':
      return `Version ${state.update.version} was not installed. The notice at the top of the screen says why.`;
  }
}

export function UpdateSettings({ store = updates }: { store?: UpdateStore }) {
  const state = useUpdateState(store);
  const [atStart, setAtStart] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getCheckAtStart()
      .then((on) => {
        if (!cancelled) setAtStart(on);
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(`The update setting could not be read. ${errorMessage(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function changeAtStart(on: boolean) {
    setProblem(null);
    setSaving(true);
    try {
      await setCheckAtStart(on);
      setAtStart(on);
    } catch (error) {
      setProblem(`The setting was not saved. ${errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  }

  const status = statusText(state);
  const hidden = (state.phase === 'available' || state.phase === 'ready' || state.phase === 'failed') && state.hidden;
  const updating = state.phase === 'downloading' || state.phase === 'installing';

  return (
    <div className="appupdate-settings">
      <h3>Updates</h3>
      {status !== null && (
        <p role="status" className="appupdate-status">
          {status}
        </p>
      )}
      {state.phase === 'check-failed' && (
        <Callout tone="warning">
          <p>Could not check for updates. {checkFailureText(state.problem, state.message)}</p>
        </Callout>
      )}
      <div className="actions">
        <Button
          onClick={() => void store.checkNow()}
          busy={state.phase === 'checking' && state.manual}
          busyLabel="Checking…"
          disabled={updating}
        >
          Check for updates
        </Button>
        {hidden && (
          <Button variant="ghost" onClick={() => store.show()}>
            Show the update
          </Button>
        )}
      </div>
      <Checkbox
        label="Check for updates when PIToolkit starts"
        checked={atStart ?? true}
        disabled={atStart === null || saving}
        onChange={(on) => void changeAtStart(on)}
        hint="To check, PIToolkit asks GitHub, where its updates are published, for a small file that says what the newest version is. Nothing about you, your records or your computer is sent, beyond what any web request carries (this computer’s internet address). With this turned off, PIToolkit only contacts the internet when you choose Check for updates."
      />
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <p className="hint">Updates are never installed by themselves: PIToolkit tells you about a new version, and you choose when.</p>
    </div>
  );
}
