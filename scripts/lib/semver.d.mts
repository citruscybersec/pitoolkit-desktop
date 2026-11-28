export const VERSION_PATTERN: RegExp;
export function isValidVersion(text: unknown): boolean;
export function isTestVersion(text: unknown): boolean;
export function compareVersions(a: string, b: string): number;
