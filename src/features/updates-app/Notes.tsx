import type { ReactNode } from 'react';

import { notesBlocks } from './logic';

/** Release notes as headings, paragraphs and lists. Text only: nothing in them is read as markup. */
export function Notes({ markdown, label }: { markdown: string; label: string }) {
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
  for (const block of notesBlocks(markdown)) {
    if (block.kind === 'bullet') {
      bullets.push(block.text);
      continue;
    }
    flush();
    out.push(
      block.kind === 'heading' ? (
        <h3 key={`h-${out.length}`}>{block.text}</h3>
      ) : (
        <p key={`p-${out.length}`}>{block.text}</p>
      ),
    );
  }
  flush();
  if (out.length === 0) return <p className="muted">The new version came without notes.</p>;
  // Scrolls on its own when long; focusable so it can be scrolled by keyboard.
  return (
    <div className="appupdate-notes" tabIndex={0} role="region" aria-label={label}>
      {out}
    </div>
  );
}
