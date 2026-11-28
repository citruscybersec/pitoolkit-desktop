// What the PI sees on reaching a part of the app whose section is switched
// off: an old link, a back step, or a case tab address. Nothing was deleted,
// so it says how to switch the section back on.

import { sectionName, type SectionId } from '../lib/sections';
import { ButtonLink, Callout, PageHeader } from '../ui';

/** Settings, scrolled to the Sections switches. */
export const SECTIONS_SETTINGS_PATH = '/settings?section=sections';

/**
 * One line and, under it with the usual space, the way to switch the section
 * on. For a case tab, inside the case.
 */
export function SectionOffNote({ section }: { section: SectionId }) {
  return (
    <Callout>
      <p>The {sectionName(section)} section is turned off.</p>
      <div className="actions section-off-actions">
        <ButtonLink to={SECTIONS_SETTINGS_PATH} variant="primary">
          Turn it on in Settings
        </ButtonLink>
      </div>
    </Callout>
  );
}

/** A whole screen, for a route of a section that is off. `home` is where Back goes when the PI came from nowhere. */
export function SectionOffScreen({ section, home }: { section: SectionId; home: { to: string; label: string } | null }) {
  return (
    <section className="narrow">
      <PageHeader title={sectionName(section)} back={home ?? undefined} />
      <SectionOffNote section={section} />
    </section>
  );
}
