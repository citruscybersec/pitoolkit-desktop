// Reading what the PI types from a recovery sheet. Pure: no screen.
//
// A recovery key is 64 characters, 0–9 and A–F, printed as 16 groups of 4.
// People copy it in many ways, so spaces, dashes, line breaks and lower case
// are all accepted. The letters O, I and L are never in a key, so they are
// read as the digits they are mistaken for (0, 1, 1).

/** The 64 characters, in capitals, or `null` when it is not a recovery key. */
export function readRecoveryKey(typed: string): string | null {
  const cleaned = typed
    .replace(/[\s\-–—_.,]/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return /^[0-9A-F]{64}$/.test(cleaned) ? cleaned : null;
}

/** What the PI typed for the last two groups, as 8 capitals, or `null` when it cannot be 8 characters 0–9 and A–F. */
export function readLastTwoGroups(typed: string): string | null {
  const cleaned = typed
    .replace(/[\s\-–—_.,]/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return /^[0-9A-F]{8}$/.test(cleaned) ? cleaned : null;
}

/** `1234ABCD…` → `['1234', 'ABCD', …]`. */
export function groupsOf(key: string): string[] {
  return key.match(/.{1,4}/g) ?? [];
}

/** The 16 groups in four rows of four, as printed: `1234 ABCD 5678 EF90`. */
export function rowsOf(groups: readonly string[]): string[] {
  const rows: string[] = [];
  for (let i = 0; i < groups.length; i += 4) rows.push(groups.slice(i, i + 4).join(' '));
  return rows;
}
