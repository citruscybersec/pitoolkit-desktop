export const PLACEHOLDER_PREFIX: string;
export const UPDATE_ENDPOINT: string;
export interface UpdaterConfig {
  pubkey?: unknown;
  endpoints?: unknown;
  windows?: { installMode?: unknown };
}
export function readUpdaterConfig(root: string): UpdaterConfig | null;
export function isPlaceholderKey(pubkey: unknown): boolean;
export function keyProblem(pubkey: unknown): string | null;
export function updaterConfigProblems(updater: UpdaterConfig | null): string[];
export const SIGNING_SECRETS: string[];
export function missingSecrets(env: Record<string, string | undefined>): string[];
