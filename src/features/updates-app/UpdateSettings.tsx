// Settings › About: "Check for updates", what the last check found, and
// whether to check when PIToolkit starts.

import { useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { Button, Callout, Checkbox, More } from '../../ui';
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
        : `Version ${state.update.version} is available. See the notice at the top of the screen.`;
    case 'downloading':
      return `Downloading version ${state.update.version}. See the notice at the top of the screen.`;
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
        hint={
          <>
            Asks GitHub for the newest version number. Nothing about you or your records is sent.
            <More label="More about checking for updates">
              GitHub is where PIToolkit&rsquo;s updates are published. Like any web request, the check carries this
              computer&rsquo;s internet address. With this turned off, PIToolkit only goes online when you choose Check
              for updates.
            </More>
          </>
        }
      />
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <p className="hint">Updates are never installed until you choose to.</p>
    </div>
  );
}
