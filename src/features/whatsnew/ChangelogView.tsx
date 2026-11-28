import type { ReactNode } from 'react';

import type { ChangelogBlock, ChangelogEntry } from './changelog';

/** One group's blocks: paragraphs as they are, runs of bullets as one list. */
function Blocks({ blocks }: { blocks: readonly ChangelogBlock[] }) {
  const out: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    const items = bullets;
    out.push(
      <ul key={`list-${out.length}`}>
        {items.map((text, index) => (
          <li key={index}>{text}</li>
        ))}
      </ul>,
    );
    bullets = [];
  };
  for (const block of blocks) {
    if (block.kind === 'bullet') {
      bullets.push(block.text);
    } else {
      flush();
      out.push(<p key={`p-${out.length}`}>{block.text}</p>);
    }
  }
  flush();
  return <>{out}</>;
}

/** One version's notes: the date, an introduction, then each group of changes. */
export function ChangelogEntryView({ entry, headingLevel }: { entry: ChangelogEntry; headingLevel: 2 | 3 }) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const SubHeading = headingLevel === 2 ? 'h3' : 'h4';
  return (
    <article className="whatsnew-entry" aria-label={`Version ${entry.version}`}>
      <Heading className="whatsnew-version">
        Version {entry.version} <span className="whatsnew-date">{entry.dateText}</span>
      </Heading>
      {entry.intro.map((text, index) => (
        <p key={index}>{text}</p>
      ))}
      {entry.sections.map((section) => (
        <section key={section.title} className="whatsnew-group">
          <SubHeading>{section.title}</SubHeading>
          <Blocks blocks={section.blocks} />
        </section>
      ))}
    </article>
  );
}
