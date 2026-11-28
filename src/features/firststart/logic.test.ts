import { describe, expect, it } from 'vitest';

import { FIRST_START_OPEN } from '../../lib/settings';
import { decideFirstStart, GUIDE_OPEN, type FirstStartFacts } from './logic';

const fresh: FirstStartFacts = { stored: null, hasRecords: false, businessName: null, forced: false };

describe('whether the set-up guide shows', () => {
  it('shows on a new install and remembers it as open', () => {
    expect(decideFirstStart(fresh)).toEqual({ show: true, remember: 'open', reason: 'new-install' });
    // An empty or blank business name is no business name.
    expect(decideFirstStart({ ...fresh, businessName: '   ' }).show).toBe(true);
    expect(decideFirstStart({ ...fresh, stored: '  ' }).show).toBe(true);
  });

  it('never shows uninvited on an install in use, and remembers it is not needed', () => {
    expect(decideFirstStart({ ...fresh, hasRecords: true })).toEqual({ show: false, remember: 'not-needed', reason: 'in-use' });
    expect(decideFirstStart({ ...fresh, businessName: 'Example Investigations' })).toEqual({
      show: false,
      remember: 'not-needed',
      reason: 'in-use',
    });
  });

  it.each(['finished', 'skipped', 'not-needed', 'something a later version wrote'])('stays away once stored as %s', (stored) => {
    expect(decideFirstStart({ ...fresh, stored })).toEqual({ show: false, remember: null, reason: 'done' });
  });

  it('shows while marked open, whatever the records hold', () => {
    expect(decideFirstStart({ ...fresh, stored: 'open', hasRecords: true, businessName: 'Example' })).toEqual({
      show: true,
      remember: null,
      reason: 'open',
    });
  });

  it('shows when preview asks for it, and remembers nothing', () => {
    expect(decideFirstStart({ ...fresh, stored: 'finished', hasRecords: true, forced: true })).toEqual({
      show: true,
      remember: null,
      reason: 'preview',
    });
  });

  it('uses the value Settings writes to run it again', () => {
    expect(GUIDE_OPEN).toBe(FIRST_START_OPEN);
  });
});
