import { describe, expect, it } from 'vitest';

import { versionLabel } from './versionLabel';

describe('the version line', () => {
  it('names a test build, and gives a release its plain version', () => {
    expect(versionLabel('0.3.0-test.8')).toBe('Test build 0.3.0-test.8');
    expect(versionLabel('0.3.0')).toBe('Version 0.3.0');
    expect(versionLabel('1.0.0-beta.1')).toBe('Version 1.0.0-beta.1');
  });
});
