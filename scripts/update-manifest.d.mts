export const PLATFORM: string;
export function releaseFileUrl(repo: string, tag: string, fileName: string): string;
export interface UpdateManifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
}
export function buildUpdateManifest(parts: {
  version: string;
  notes: string;
  pubDate: Date;
  signature: string;
  url: string;
}): UpdateManifest;
