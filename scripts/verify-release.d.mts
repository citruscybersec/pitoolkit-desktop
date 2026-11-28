export const FIXED_SETUP_NAME: string;
export const DEFAULT_REPO: string;
export function parsePublicKey(pubkey: string): { keyId: Buffer; key: Buffer };
export function parseSignature(signature: string): {
  prehashed: boolean;
  keyId: Buffer;
  signature: Buffer;
  trustedComment: string;
  globalSignature: Buffer;
};
export function trustedFields(trustedComment: string): Record<string, string>;
export function verifyMinisign(data: Uint8Array, signature: string, pubkey: string): Record<string, string>;
export class CheckFailed extends Error {
  todo: string;
  constructor(message: string, todo: string);
}
export interface ReleaseAsset {
  name: string;
  url?: string;
  digest?: string | null;
}
export interface ReleaseInfo {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: ReleaseAsset[];
}
export interface GithubReader {
  local?: boolean;
  release(tag: string): Promise<ReleaseInfo | null>;
  latest(): Promise<ReleaseInfo | null>;
  download(asset: ReleaseAsset): Promise<Uint8Array>;
}
export function verifyRelease(options: {
  tag: string;
  repo: string;
  pubkey: unknown;
  github: GithubReader;
  report?: (line: string) => void;
}): Promise<void>;
export function githubReader(
  repo: string,
  options?: { token?: string; fetchImpl?: typeof fetch; filesFolder?: string },
): GithubReader;
