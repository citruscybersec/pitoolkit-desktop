import { describe, expect, it } from 'vitest';

import { canRetry, checkFailureText, installFailureText, notesBlocks, progressPercent, progressText } from './logic';

describe('the words for a check that failed', () => {
  it('says what to do for each kind of problem, without jargon', () => {
    expect(checkFailureText('offline', 'error sending request')).toMatch(/connected to the internet, then try again/);
    expect(checkFailureText('not-published', 'Could not fetch a valid release JSON')).toMatch(/normal until a version with in-app updates has been published/);
    expect(checkFailureText('unreadable', 'missing field `version`')).toMatch(/could not be read/);
    for (const problem of ['offline', 'not-published', 'unreadable'] as const) {
      const text = checkFailureText(problem, 'raw text from the updater');
      expect(text).not.toContain('raw text');
      expect(text).not.toMatch(/JSON|endpoint|HTTP|!/);
    }
  });

  it('passes on the message for anything else', () => {
    expect(checkFailureText('other', 'Preview mode has no updater.')).toBe('Something went wrong while checking. Preview mode has no updater.');
  });
});

describe('the words for an update that did not install', () => {
  it('names the reason in plain words', () => {
    expect(installFailureText('offline', '')).toMatch(/download stopped before it finished/);
    expect(installFailureText('signature', '')).toMatch(/did not pass PIToolkit’s safety check/);
    expect(installFailureText('no-key', '')).toMatch(/built without the key/);
    expect(installFailureText('restore-waiting', '')).toMatch(/restore from a backup is waiting/);
    expect(installFailureText('busy', '')).toMatch(/still saving something/);
    expect(installFailureText('install', '')).toMatch(/installer could not be started, or it was cancelled/);
    expect(installFailureText('other', 'Something odd.')).toBe('The update was not installed. Something odd.');
  });

  it('offers "Try again" except where it can never work', () => {
    expect(canRetry('no-key')).toBe(false);
    for (const problem of ['offline', 'signature', 'restore-waiting', 'busy', 'install', 'other'] as const) {
      expect(canRetry(problem)).toBe(true);
    }
  });
});

describe('download progress', () => {
  it('says how much of how much', () => {
    expect(progressText({ downloaded: 4_300_000, total: 9_400_000 })).toBe('4.1 MB of 9.0 MB');
    expect(progressText({ downloaded: 2048, total: null })).toBe('2.0 KB');
    // Never more than the whole.
    expect(progressText({ downloaded: 9_500_000, total: 9_400_000 })).toBe('9.0 MB of 9.0 MB');
  });

  it('gives a share from 0 to 100, or nothing when the size is unknown', () => {
    expect(progressPercent({ downloaded: 0, total: 100 })).toBe(0);
    expect(progressPercent({ downloaded: 41, total: 100 })).toBe(41);
    expect(progressPercent({ downloaded: 120, total: 100 })).toBe(100);
    expect(progressPercent({ downloaded: 5, total: null })).toBeNull();
    expect(progressPercent({ downloaded: 5, total: 0 })).toBeNull();
  });
});

describe('release notes', () => {
  it('reads the changelog section the release workflow publishes', () => {
    const notes = '### New\n\n- First thing.\n- Second thing that goes\n  on to a second line.\n\nA paragraph\nover two lines.\n\n### Fixed\n* A fix.';
    expect(notesBlocks(notes)).toEqual([
      { kind: 'heading', text: 'New' },
      { kind: 'bullet', text: 'First thing.' },
      { kind: 'bullet', text: 'Second thing that goes on to a second line.' },
      { kind: 'paragraph', text: 'A paragraph over two lines.' },
      { kind: 'heading', text: 'Fixed' },
      { kind: 'bullet', text: 'A fix.' },
    ]);
  });

  it('keeps anything else as plain text', () => {
    expect(notesBlocks('<script>alert(1)</script>\r\n\r\n')).toEqual([{ kind: 'paragraph', text: '<script>alert(1)</script>' }]);
    expect(notesBlocks('')).toEqual([]);
  });
});
