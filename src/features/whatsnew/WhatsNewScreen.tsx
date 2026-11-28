import { useMemo } from 'react';

import { Callout, Card, PageHeader } from '../../ui';
import { ChangelogEntryView } from './ChangelogView';
import { readChangelog } from './changelog';

/** The whole changelog, newest first. */
export function WhatsNewScreen() {
  const result = useMemo(() => readChangelog(), []);
  return (
    <section className="whatsnew-screen readable">
      <PageHeader title="What's new" meta={`You have version ${__APP_VERSION__}.`} back={{ to: '/settings', label: 'Settings' }} />
      {result.ok ? (
        result.entries.map((entry) => (
          <Card key={entry.version}>
            <ChangelogEntryView entry={entry} headingLevel={2} />
          </Card>
        ))
      ) : (
        <Callout tone="warning">
          <p>The list of changes could not be read. The app itself is not affected.</p>
        </Callout>
      )}
    </section>
  );
}
