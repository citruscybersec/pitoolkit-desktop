import { describe, expect, it } from 'vitest';

import { linkProblem } from './EvidenceFiles';

describe('linkProblem', () => {
  it('is null when every file linked', () => {
    expect(linkProblem({ linked: ['a.jpg'], alreadyLinked: ['b.jpg'], failed: [] })).toBeNull();
  });

  it('names the files that are saved but not linked and says how to recover', () => {
    const text = linkProblem({ linked: [], alreadyLinked: [], failed: [{ name: 'Photo (2).jpg', message: 'Disk busy.' }] });
    expect(text).toContain('"Photo (2).jpg"');
    expect(text).toContain('in the case folder');
    expect(text).toContain('Choose them from the case folder');
  });
});
