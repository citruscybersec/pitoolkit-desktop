// File names of every kind a case folder holds are hidden from the log (found in testing, November 2026).
import { describe, expect, it } from 'vitest';

import { scrub } from './log';

describe('unquoted file names of every kind the app handles', () => {
  it.each([
    'Harlow Affidavit.docm',
    'Okafor Stakeout 0412.mts',
    'Okafor porch.dng',
    'Okafor porch.cr2',
    'Okafor call.amr',
    'Harlow brief.wpd',
    'Okafor timeline.numbers',
    'Okafor notes.md',
    'Okafor Saved Page.mht',
  ])('hides the unquoted file name %s', (name) => {
    expect(scrub(`Could not save ${name} now`)).not.toContain('Okafor');
    expect(scrub(`Could not save ${name} now`)).not.toContain('Harlow');
  });
});
