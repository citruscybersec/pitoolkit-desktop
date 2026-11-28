import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Button, Dialog } from '../../ui';
import { ChangelogEntryView } from './ChangelogView';
import { readChangelog, type ChangelogEntry } from './changelog';
import { dismissWhatsNew, loadWhatsNew } from './controller';

export interface WhatsNewProps {
  /** The version that is running. Defaults to the version in package.json. */
  version?: string;
  /** The changelog text. Defaults to CHANGELOG.md as bundled at build time. */
  changelog?: string;
  /**
   * Called once, when there is nothing to show or the note has been closed,
   * so the shell can start what must wait for it (the update check).
   */
  onSettled?: () => void;
}

/** Anything that goes wrong inside "What's new" shows nothing instead of breaking the app. */
class Quiet extends Component<{ children: ReactNode; onFailed: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    // Deliberately silent; there is nothing the person could do about it.
    this.props.onFailed();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function WhatsNewDialog({
  version,
  changelog,
  settled,
}: Required<Pick<WhatsNewProps, 'version'>> & Pick<WhatsNewProps, 'changelog'> & { settled: () => void }) {
  const [entries, setEntries] = useState<ChangelogEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    const parsed = readChangelog(changelog);
    if (!parsed.ok) {
      settled();
      return undefined;
    }
    void loadWhatsNew(version, parsed.entries).then((found) => {
      if (cancelled) return;
      setEntries(found);
      if (found.length === 0) settled();
    });
    return () => {
      cancelled = true;
    };
  }, [version, changelog]);

  const close = useCallback(() => {
    setEntries([]);
    void dismissWhatsNew(version);
    settled();
  }, [version, settled]);

  if (entries.length === 0) return null;
  return (
    <Dialog
      open
      onClose={close}
      title="What's new"
      size="medium"
      footer={
        <Button variant="primary" onClick={close}>
          Got it
        </Button>
      }
    >
      <div className="whatsnew-dialog">
        {entries.map((entry) => (
          <ChangelogEntryView key={entry.version} entry={entry} headingLevel={3} />
        ))}
      </div>
    </Dialog>
  );
}

/**
 * Tells the investigator what changed, once, the first time a new version
 * runs. It loads its own state and renders nothing until it knows there is
 * something to show. It is safe to mount anywhere, and never throws.
 *
 *   <WhatsNew />
 */
export function WhatsNew({ version = __APP_VERSION__, changelog, onSettled }: WhatsNewProps) {
  // Once only, whichever way it settles; kept in a ref so a new callback does not reload the notes.
  const done = useRef(false);
  const latest = useRef(onSettled);
  latest.current = onSettled;
  const settled = useCallback(() => {
    if (done.current) return;
    done.current = true;
    latest.current?.();
  }, []);
  return (
    <Quiet onFailed={settled}>
      <WhatsNewDialog version={version} changelog={changelog} settled={settled} />
    </Quiet>
  );
}
