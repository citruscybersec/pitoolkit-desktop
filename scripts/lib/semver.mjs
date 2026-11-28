// Reading and comparing version numbers. No file access, so the app can use it too.

/** MAJOR.MINOR.PATCH, optionally followed by -test.N (the test channel). No leading zeros. */
export const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-test\.([1-9]\d*))?$/;

export function isValidVersion(text) {
  return typeof text === 'string' && VERSION_PATTERN.test(text);
}

/** True for a test-channel version such as 0.3.0-test.1. */
export function isTestVersion(text) {
  const match = typeof text === 'string' ? VERSION_PATTERN.exec(text) : null;
  return match !== null && match[4] !== undefined;
}

/**
 * Orders two valid versions: negative if a is older, positive if a is newer,
 * 0 if equal. A test version is older than the same version without a
 * suffix (0.3.0-test.2 is older than 0.3.0), as in semantic versioning.
 */
export function compareVersions(a, b) {
  const left = VERSION_PATTERN.exec(a);
  const right = VERSION_PATTERN.exec(b);
  if (!left || !right) throw new Error(`Cannot compare "${a}" and "${b}": not versions like 1.2.3 or 1.2.3-test.1.`);
  for (let i = 1; i <= 3; i += 1) {
    const difference = Number(left[i]) - Number(right[i]);
    if (difference !== 0) return difference;
  }
  if (left[4] === undefined && right[4] === undefined) return 0;
  if (left[4] === undefined) return 1;
  if (right[4] === undefined) return -1;
  return Number(left[4]) - Number(right[4]);
}
