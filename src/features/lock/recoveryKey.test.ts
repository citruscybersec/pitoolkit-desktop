import { describe, expect, it } from 'vitest';

import { groupsOf, readLastTwoGroups, readRecoveryKey, rowsOf } from './recoveryKey';

const KEY = '4A3D049817C6389AB4D457D7413FD07305C2ABB18790916CC756D6521E4B5A75';

describe('readRecoveryKey', () => {
  it('reads the key as printed, with spaces, dashes, line breaks or none', () => {
    expect(readRecoveryKey(KEY)).toBe(KEY);
    expect(readRecoveryKey(groupsOf(KEY).join(' '))).toBe(KEY);
    expect(readRecoveryKey(groupsOf(KEY).join('-'))).toBe(KEY);
    expect(readRecoveryKey(rowsOf(groupsOf(KEY)).join('\n'))).toBe(KEY);
    expect(readRecoveryKey(`  ${groupsOf(KEY).join(' – ')}  `)).toBe(KEY);
  });

  it('accepts small letters', () => {
    expect(readRecoveryKey(KEY.toLowerCase())).toBe(KEY);
  });

  it('reads O as 0 and I or L as 1, which a key never holds', () => {
    expect(readRecoveryKey(KEY.replace(/0/g, 'O').replace(/1/g, 'l'))).toBe(KEY);
    expect(readRecoveryKey(KEY.replace(/1/g, 'I'))).toBe(KEY);
  });

  it('refuses what is not 64 characters 0–9 and A–F', () => {
    expect(readRecoveryKey('')).toBeNull();
    expect(readRecoveryKey(KEY.slice(4))).toBeNull();
    expect(readRecoveryKey(`${KEY}0`)).toBeNull();
    expect(readRecoveryKey(KEY.replace('A', 'G'))).toBeNull();
    expect(readRecoveryKey(KEY.replace('A', '?'))).toBeNull();
  });
});

describe('readLastTwoGroups', () => {
  it('reads the two groups in any of the usual ways', () => {
    expect(readLastTwoGroups('1E4B 5A75')).toBe('1E4B5A75');
    expect(readLastTwoGroups('1e4b-5a75')).toBe('1E4B5A75');
    expect(readLastTwoGroups('IE4B5A75')).toBe('1E4B5A75');
  });

  it('refuses anything else', () => {
    expect(readLastTwoGroups('1E4B')).toBeNull();
    expect(readLastTwoGroups('1E4B 5A75 0000')).toBeNull();
    expect(readLastTwoGroups('ZZZZ 5A75')).toBeNull();
  });
});

describe('formatting', () => {
  it('splits a key into 16 groups and four rows of four', () => {
    expect(groupsOf(KEY)).toHaveLength(16);
    expect(groupsOf(KEY)[15]).toBe('5A75');
    expect(rowsOf(groupsOf(KEY))).toEqual(['4A3D 0498 17C6 389A', 'B4D4 57D7 413F D073', '05C2 ABB1 8790 916C', 'C756 D652 1E4B 5A75']);
  });
});
