// The contract between the shell and each feature. See "How features plug
// in" in AGENTS.md. Each `src/features/<id>/index.ts` exports
// `feature: FeatureModule`; the shell finds it on its own.

import type { ReactNode } from 'react';

import type { SavedFile } from '../lib/files';
import type { SectionId } from '../lib/sections';
import type { CaseRecord } from './cases';

export interface FeatureModule {
  id: string;
  // The section of the app the feature belongs to (src/lib/sections.ts). While
  // that section is off, the shell leaves out its nav items, case tabs,
  // case-list actions and calendar dates, does not run its hooks, and shows
  // "turned off" for its routes. No section: always on.
  section?: SectionId;
  nav?: { label: string; path: string; order: number }[];
  routes?: { path: string; render: (params: Record<string, string>) => ReactNode }[];
  caseTabs?: { id: string; label: string; order: number; render: (props: { record: CaseRecord }) => ReactNode }[];
  caseListActions?: { label: string; path: string; order: number }[];
  // Inclusive YYYY-MM-DD. With `options.openOnlyBefore`, dates before that
  // day that are done, or can never be overdue (a court date, an event), may
  // be left out: Today asks that way, so years of past dates are not read.
  calendarEvents?: (from: string, to: string, options?: CalendarQueryOptions) => Promise<CalendarEvent[]>;
  // `folderPath` is the case folder. `file.name` is the file's name from the
  // case folder: for a file saved into a subfolder it has the subfolders in
  // front (`Court documents\\Complaint.pdf`), so `caseFilePath(folderPath,
  // file.name)` is always the file.
  onCaseFileSaved?: (ctx: { caseId: number; folderPath: string; file: SavedFile; bytes: Uint8Array }) => Promise<void>;
  onAppStart?: () => Promise<void>;
}

export interface CalendarEvent {
  id: string;            // unique across features, e.g. "task-12"
  date: string;          // YYYY-MM-DD
  time?: string;         // HH:MM
  title: string;
  kind: 'task' | 'deadline' | 'court_date' | 'event' | 'reminder' | 'update_due' | 'meeting' | 'training' | 'license_renewal';
  caseId?: number;
  link?: string;         // route to open
  done?: boolean;
}

export type NavItem = NonNullable<FeatureModule['nav']>[number];
export type FeatureRoute = NonNullable<FeatureModule['routes']>[number];
export type CaseTab = NonNullable<FeatureModule['caseTabs']>[number];
export type CaseListAction = NonNullable<FeatureModule['caseListActions']>[number];
export type CaseFileSavedContext = Parameters<NonNullable<FeatureModule['onCaseFileSaved']>>[0];

/** What a calendar source may leave out. Leaving out nothing is always correct. */
export interface CalendarQueryOptions {
  /** `YYYY-MM-DD`: before this day, only dates still to finish (not done, and a task, deadline, reminder or update due) are wanted. */
  openOnlyBefore?: string;
}
