export const VERSION_PATTERN: RegExp;
export interface VersionPlace {
  file: string;
  label: string;
  version: string | null;
}
export function isValidVersion(text: unknown): boolean;
export function isTestVersion(text: unknown): boolean;
export function compareVersions(a: string, b: string): number;
export function readVersions(root: string): VersionPlace[];
export function currentVersion(root: string): string;
export function writeVersion(root: string, version: string): void;
