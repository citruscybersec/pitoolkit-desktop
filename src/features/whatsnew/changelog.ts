// The changelog as the app has it: CHANGELOG.md, bundled at build time, and
// read with the same parser the release workflow uses.

import { parseChangelog, type ChangelogEntry } from '../../../scripts/lib/changelog.mjs';
import bundledText from '../../../CHANGELOG.md?raw';

export type { ChangelogBlock, ChangelogEntry, ChangelogSection } from '../../../scripts/lib/changelog.mjs';

export type ChangelogResult = { ok: true; entries: ChangelogEntry[] } | { ok: false; message: string };

/** Reads changelog text. Never throws: a file that cannot be read gives `ok: false` and a message. */
export function readChangelog(text: string = bundledText): ChangelogResult {
  try {
    return { ok: true, entries: parseChangelog(text) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    return { ok: false, message: detail };
  }
}
