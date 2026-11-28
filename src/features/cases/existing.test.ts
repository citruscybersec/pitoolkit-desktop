import { describe, expect, it } from 'vitest';

import { caseLinkedTo, sameFolder } from '../../shared/cases';
import { closedAtForExisting, folderNameOf } from './existing';

describe('folderNameOf', () => {
  it('is the last part of the path, whatever the separators', () => {
    expect(folderNameOf('Z:\\Cases\\Smith v. Jones')).toBe('Smith v. Jones');
    expect(folderNameOf('Z:\\Cases\\Smith v. Jones\\')).toBe('Smith v. Jones');
    expect(folderNameOf('\\\\nas\\cases\\2024\\Harlow')).toBe('Harlow');
    expect(folderNameOf('/home/pi/cases/Harlow/')).toBe('Harlow');
    expect(folderNameOf('  Z:\\Cases\\Okafor  ')).toBe('Okafor');
  });

  it('is empty for a drive or a server on its own, which are not names', () => {
    expect(folderNameOf('Z:\\')).toBe('');
    expect(folderNameOf('Z:')).toBe('');
    expect(folderNameOf('\\\\nas')).toBe('');
    expect(folderNameOf('')).toBe('');
  });

  it('keeps a share name, which can be the case folder itself', () => {
    expect(folderNameOf('\\\\nas\\Harlow')).toBe('Harlow');
  });
});

describe('sameFolder and caseLinkedTo', () => {
  it('compares as Windows does: case, slashes and a trailing separator do not matter', () => {
    expect(sameFolder('Z:\\Cases\\Smith', 'z:/cases/smith/')).toBe(true);
    expect(sameFolder('Z:\\Cases\\Smith', 'Z:\\Cases\\Smith v. Jones')).toBe(false);
    expect(sameFolder('Z:\\Cases\\Smith', 'Z:\\Cases')).toBe(false);
    expect(sameFolder('', '')).toBe(false);
  });

  it('finds the case that already has the folder', () => {
    const cases = [
      { id: 1, folderPath: 'Z:\\Cases\\Harlow' },
      { id: 2, folderPath: 'Z:\\Cases\\Okafor\\' },
    ];
    expect(caseLinkedTo(cases, 'z:\\cases\\okafor')?.id).toBe(2);
    expect(caseLinkedTo(cases, 'Z:\\Cases\\Okafor\\Photos')).toBeNull();
    expect(caseLinkedTo([], 'Z:\\Cases\\Harlow')).toBeNull();
  });
});

describe('closedAtForExisting', () => {
  const now = new Date(2026, 10, 27, 14, 5);

  it('uses the date given, at the start of that day', () => {
    expect(closedAtForExisting('2024-03-15', now)).toBe('2024-03-15T00:00');
    expect(closedAtForExisting('2026-11-27', now)).toBe('2026-11-27T00:00');
  });

  it('uses now when no date is given', () => {
    expect(closedAtForExisting('', now)).toBe('2026-11-27T14:05');
  });

  it('refuses a date after today and anything that is not a date', () => {
    expect(() => closedAtForExisting('2026-11-28', now)).toThrow('cannot be after today');
    expect(() => closedAtForExisting('15/03/2024', now)).toThrow('Enter the date');
  });
});
