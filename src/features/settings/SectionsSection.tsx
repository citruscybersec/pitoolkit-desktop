// Settings › Sections: one switch for each part of the app the PI can hide.
// A change applies at once; nothing is deleted.

import { useEffect, useRef, useState } from 'react';

import { useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { SECTIONS, sectionName, setSectionOn, useSectionsOff, type SectionId } from '../../lib/sections';
import { Callout, Card, More, Switch } from '../../ui';

/**
 * The switches themselves, one per section, with a warning if a change could
 * not be saved. Settings shows them; the first-start guide can show the same.
 */
export function SectionSwitches() {
  const off = useSectionsOff();
  const [problem, setProblem] = useState<string | null>(null);

  async function change(id: SectionId, on: boolean) {
    setProblem(null);
    try {
      await setSectionOn(id, on);
    } catch (error) {
      setProblem(`${sectionName(id)} could not be turned ${on ? 'on' : 'off'}. ${errorMessage(error)} Try again.`);
    }
  }

  return (
    <div className="settings-sections">
      {SECTIONS.map((section) => (
        <Switch
          key={section.id}
          label={section.name}
          hint={section.description}
          checked={!off.has(section.id)}
          onChange={(on) => void change(section.id, on)}
        />
      ))}
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
    </div>
  );
}

export function SectionsSection() {
  // `?section=sections` (from a "turned off" screen) brings this section into view.
  const asked = useRoute().query.get('section') === 'sections';
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (asked) sectionRef.current?.scrollIntoView({ block: 'start' });
  }, [asked]);

  return (
    <section ref={sectionRef} aria-labelledby="settings-sections-heading" className="settings-section">
      <h2 id="settings-sections-heading">Sections</h2>
      <Card>
        <p>
          Hide the parts of PIToolkit you do not use. Nothing is deleted.
          <More label="More about sections">
            A section that is off leaves the menu and the case tabs, and its dates leave Today and the calendar. Its
            records stay exactly as they were, and an export still includes them. Turn it on again and everything is
            back. Today, Cases, Contacts, Calendar and Settings are always there, and so are a case’s Overview, People,
            Files and Tasks.
          </More>
        </p>
        <SectionSwitches />
      </Card>
    </section>
  );
}
