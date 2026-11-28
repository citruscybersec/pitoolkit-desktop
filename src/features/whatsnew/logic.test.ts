import { describe, expect, it } from 'vitest';

import { parseChangelog } from '../../../scripts/lib/changelog.mjs';
import { decideWhatsNew } from './logic';

const entries = parseChangelog(`# T

## 0.4.0 (5 January 2027)
### New
- Four.

## 0.3.0 (3 December 2026)
### New
- Three.

## 0.2.0 (26 November 2026)
### New
- Two.
`);

const decide = (current: string, lastSeen: string | null, hasExistingData = false) =>
  decideWhatsNew({ entries, current, lastSeen, hasExistingData });

const versions = (result: ReturnType<typeof decide>) =>
  result.action === 'show' ? result.entries.map((entry) => entry.version) : result.action;

describe('when "What\'s new" shows', () => {
  it('shows nothing on a fresh install, but remembers the version', () => {
    expect(decide('0.3.0', null)).toEqual({ action: 'remember' });
  });

  it('shows nothing when the version seen is the version running', () => {
    expect(decide('0.3.0', '0.3.0')).toEqual({ action: 'nothing' });
  });

  it('shows the new version once after an update', () => {
    expect(versions(decide('0.3.0', '0.2.0'))).toEqual(['0.3.0']);
  });

  it('shows every version skipped, newest first, and nothing older than the last seen', () => {
    expect(versions(decide('0.4.0', '0.2.0'))).toEqual(['0.4.0', '0.3.0']);
    expect(versions(decide('0.4.0', '0.1.0'))).toEqual(['0.4.0', '0.3.0', '0.2.0']);
  });

  it('shows nothing and changes nothing after going back to an older version', () => {
    expect(decide('0.2.0', '0.3.0')).toEqual({ action: 'nothing' });
  });

  it('shows the running version once when the app was in use before it remembered anything', () => {
    expect(versions(decide('0.3.0', null, true))).toEqual(['0.3.0']);
  });

  it('remembers quietly when the app was in use but has nothing written for this version', () => {
    expect(decide('0.9.0', null, true)).toEqual({ action: 'remember' });
  });

  it('treats an unreadable stored value like nothing stored', () => {
    expect(decide('0.3.0', 'garbage')).toEqual({ action: 'remember' });
    expect(versions(decide('0.3.0', 'garbage', true))).toEqual(['0.3.0']);
    expect(decide('0.3.0', '')).toEqual({ action: 'remember' });
  });

  it('shows nothing when the running version is not a version', () => {
    expect(decide('dev', '0.2.0')).toEqual({ action: 'nothing' });
    expect(decide('', null)).toEqual({ action: 'nothing' });
  });

  it('remembers quietly when a newer version has no notes', () => {
    expect(decide('0.4.1', '0.4.0')).toEqual({ action: 'remember' });
  });
});

describe('test versions', () => {
  it('shows the notes written for the finished version the first time a test version runs', () => {
    expect(versions(decide('0.3.0-test.1', '0.2.0'))).toEqual(['0.3.0']);
  });

  it('does not show the finished version\'s notes for the version before it', () => {
    expect(versions(decide('0.3.0-test.1', '0.2.0'))).not.toContain('0.4.0');
  });

  it('shows nothing when the same test version runs again', () => {
    expect(decide('0.3.0-test.1', '0.3.0-test.1')).toEqual({ action: 'nothing' });
  });

  it('shows the notes again for the next test version, and again for the finished one', () => {
    expect(versions(decide('0.3.0-test.2', '0.3.0-test.1'))).toEqual(['0.3.0']);
    expect(versions(decide('0.3.0', '0.3.0-test.2'))).toEqual(['0.3.0']);
  });

  it('shows nothing after going from a test version back to the version before it', () => {
    expect(decide('0.2.0', '0.3.0-test.1')).toEqual({ action: 'nothing' });
  });

  it('shows nothing after going from the finished version back to its test version', () => {
    expect(decide('0.3.0-test.3', '0.3.0')).toEqual({ action: 'nothing' });
  });

  it('on a fresh install of a test version shows nothing', () => {
    expect(decide('0.3.0-test.1', null)).toEqual({ action: 'remember' });
  });

  it('an earlier install with cases shows the notes for a test version it is running', () => {
    expect(versions(decide('0.3.0-test.1', null, true))).toEqual(['0.3.0']);
  });
});
