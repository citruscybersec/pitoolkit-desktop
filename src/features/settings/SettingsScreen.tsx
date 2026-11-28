import { useRoute } from '../../app/router';
import { AppFolderWarning, CaseFoldersSection } from '../datasafety';
import { SupportSection } from '../support';
import { PageHeader } from '../../ui';
import { AboutSection } from './AboutSection';
import { BackupSection } from './BackupSection';
import { BusinessSection } from './BusinessSection';
import { DefaultsSection } from './DefaultsSection';
import { TemplatesSection } from './TemplatesSection';

export function SettingsScreen() {
  // Sent here from another screen to fill something in: offer the way back.
  const cameToFill = useRoute().query.has('section');
  return (
    <section className="narrow settings-screen">
      <PageHeader title="Settings" backIfCame={cameToFill} />
      <AppFolderWarning />
      <BackupSection />
      <CaseFoldersSection />
      <BusinessSection />
      <DefaultsSection />
      <TemplatesSection />
      <SupportSection />
      <AboutSection />
    </section>
  );
}
