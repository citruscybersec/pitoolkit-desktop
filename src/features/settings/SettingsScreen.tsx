import { useRoute } from '../../app/router';
import { useSectionOn } from '../../lib/sections';
import { AppFolderWarning } from '../datasafety';
import { SupportSection } from '../support';
import { PageHeader } from '../../ui';
import { AboutSection } from './AboutSection';
import { BusinessSection } from './BusinessSection';
import { DefaultsSection } from './DefaultsSection';
import { SectionsSection } from './SectionsSection';
import { StorageSection } from './StorageSection';
import { TemplatesSection } from './TemplatesSection';

export function SettingsScreen() {
  // Sent here from another screen to fill something in: offer the way back.
  const cameToFill = useRoute().query.has('section');
  const documents = useSectionOn('documents');
  return (
    <section className="narrow settings-screen">
      <PageHeader title="Settings" backIfCame={cameToFill} />
      <AppFolderWarning />
      {/* First: a PI sets up where things are kept before starting work. */}
      <StorageSection />
      <BusinessSection />
      <SectionsSection />
      <DefaultsSection />
      {documents && <TemplatesSection />}
      <SupportSection />
      <AboutSection />
    </section>
  );
}
