import { useRoute } from '../../app/router';
import { useSectionOn } from '../../lib/sections';
import { AppFolderWarning, CaseFoldersSection } from '../datasafety';
import { PasswordSection } from '../lock';
import { SupportSection } from '../support';
import { PageHeader } from '../../ui';
import { AboutSection } from './AboutSection';
import { BackupSection } from './BackupSection';
import { runBackup } from './backup';
import { BusinessSection } from './BusinessSection';
import { DefaultsSection } from './DefaultsSection';
import { SectionsSection } from './SectionsSection';
import { TemplatesSection } from './TemplatesSection';

export function SettingsScreen() {
  // Sent here from another screen to fill something in: offer the way back.
  const cameToFill = useRoute().query.has('section');
  const documents = useSectionOn('documents');
  return (
    <section className="narrow settings-screen">
      <PageHeader title="Settings" backIfCame={cameToFill} />
      <AppFolderWarning />
      <BackupSection />
      {/* After Backup: both are about keeping the records safe, and its
          "Back up now first" follows on from the part above it. */}
      <PasswordSection backUp={() => runBackup()} />
      <CaseFoldersSection />
      <BusinessSection />
      <SectionsSection />
      <DefaultsSection />
      {documents && <TemplatesSection />}
      <SupportSection />
      <AboutSection />
    </section>
  );
}
