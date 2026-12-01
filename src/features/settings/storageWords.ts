// The words Settings › Storage and the set-up guide's "Where things go" step
// share, so the two describe the same things in the same words.

export const STORAGE = {
  heading: 'Storage',
  line: 'Where your case files and backups go, and how your records are kept safe. Set this up before you start work.',
  /** Where the guide's step says the same choices are found again. */
  inSettings: 'You can change these later in Settings, under Storage.',
  caseFiles: {
    heading: 'Case files',
    label: 'New case folders go in',
    line: 'Each new case gets its own folder here. A network drive is fine.',
  },
  backup: {
    label: 'Backups go in',
    line: 'Ideally a different drive from this computer, so a backup survives if the computer does not.',
  },
  moving: {
    heading: 'Moving to a new computer',
    line: 'Back up on the old computer, restore on the new one, then tell PIToolkit where the case folders are.',
    link: 'Read the steps',
  },
} as const;

/** The `?section=` value for each part of Storage, and the id of its heading. */
export const STORAGE_PARTS = {
  storage: 'settings-storage-heading',
  'case-files': 'settings-case-files-heading',
  'case-folders': 'datasafety-folders-heading',
  backup: 'settings-backup-heading',
  password: 'lock-settings-heading',
  moving: 'settings-moving-heading',
} as const;

export type StoragePart = keyof typeof STORAGE_PARTS;

/** The route to a part of Storage. */
export function storagePath(part: StoragePart): string {
  return `/settings?section=${part}`;
}
