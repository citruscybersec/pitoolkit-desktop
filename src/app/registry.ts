// Finds every feature in `src/features/*/index.ts` and gathers what each one
// adds to the app. A feature registers itself only by exporting
// `feature: FeatureModule` from its index.ts; nothing here names a feature.
//
// One broken feature must not take the others down: a bad export is logged
// and skipped, and a failing hook or calendar source is logged and ignored.
//
// A feature of a section the PI switched off (src/lib/sections.ts) is left
// out of the sidebar, the case tabs, the case-list actions, the calendar and
// the hooks, checked each time they are read, so switching needs no restart.
// Its routes stay, marked with the section, so the shell can say it is off.

import { createElement, Fragment, type ReactNode } from 'react';

import type {
  CalendarEvent,
  CalendarQueryOptions,
  CaseFileSavedContext,
  CaseListAction,
  CaseTab,
  FeatureModule,
  FeatureRoute,
  NavItem,
} from '../shared/feature';
import { describeUnknownError, log as appLog, type LogDetails } from '../lib/log';
import { isSectionOn as appIsSectionOn, type SectionId } from '../lib/sections';
import { compareRoutePatterns } from './router';

/** Where the registry reports a feature it skipped or a hook that failed: the app's log. Fixed messages; the details hold ids and kinds only. */
export interface RegistryLog {
  error(message: string, details?: LogDetails): void;
}

export interface RegisteredRoute extends FeatureRoute {
  featureId: string;
  /** The section the route's feature belongs to, if any. */
  section?: SectionId;
}

export interface RegisteredCaseTab extends CaseTab {
  /** The section the tab's feature belongs to, if any. */
  section?: SectionId;
}

export interface CalendarLoadResult {
  events: CalendarEvent[];
  /** Ids of features whose dates could not be loaded. */
  failed: string[];
}

export interface Registry {
  features: readonly FeatureModule[];
  /** Sidebar items of the sections that are on, by order. */
  readonly navItems: readonly NavItem[];
  /** Every route, most specific pattern first, including those of sections that are off. */
  routes: readonly RegisteredRoute[];
  /** Case tabs of the sections that are on, by order. */
  readonly caseTabs: readonly RegisteredCaseTab[];
  /** Every case tab, by order, including those of sections that are off. */
  allCaseTabs: readonly RegisteredCaseTab[];
  /** Buttons beside "New case" of the sections that are on, by order. */
  readonly caseListActions: readonly CaseListAction[];
  collectCalendarEvents(from: string, to: string): Promise<CalendarEvent[]>;
  loadCalendarEvents(from: string, to: string, options?: CalendarQueryOptions): Promise<CalendarLoadResult>;
  runCaseFileSavedHooks(ctx: CaseFileSavedContext): Promise<void>;
  runAppStartHooks(): Promise<void>;
}

const byOrder = <T extends { order: number; label: string }>(a: T, b: T) =>
  a.order - b.order || a.label.localeCompare(b.label);

function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  // Untimed events first within a day.
  const at = a.time ?? '';
  const bt = b.time ?? '';
  if (at !== bt) return at < bt ? -1 : 1;
  return a.title.localeCompare(b.title);
}

/** Calls a render function while React draws the returned element, not before. */
function Deferred({ run }: { run: () => ReactNode }) {
  return createElement(Fragment, null, run());
}

/**
 * A render function that does its work when React draws the element it
 * returns. So a case tab whose render function itself throws is caught by
 * the error boundary the case screen puts around the tab, instead of
 * breaking the whole case screen.
 */
export function deferRender<P>(render: (props: P) => ReactNode): (props: P) => ReactNode {
  return (props: P) => createElement(Deferred, { run: () => render(props) });
}

/**
 * Builds a registry from a list of features. The app uses the one built from
 * `src/features/`. `isSectionOn` says which sections are on; it is asked
 * each time a list is read.
 */
export function createRegistry(
  candidates: readonly (Partial<FeatureModule> | null | undefined)[],
  log: RegistryLog = appLog,
  isSectionOn: (section: SectionId | undefined) => boolean = appIsSectionOn,
): Registry {
  const features: FeatureModule[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const feature = candidate as FeatureModule | undefined;
    if (!feature || typeof feature.id !== 'string' || feature.id === '') {
      log.error('A feature was skipped because it has no id');
      continue;
    }
    if (seen.has(feature.id)) {
      log.error('A second feature with the same id was skipped', { feature: feature.id });
      continue;
    }
    seen.add(feature.id);
    features.push(feature);
  }

  const on = (feature: FeatureModule) => isSectionOn(feature.section);
  const inSection = <T,>(feature: FeatureModule, items: readonly T[] | undefined) =>
    (items ?? []).map((item) => ({ item, section: feature.section }));
  const visible = <T,>(entries: readonly { item: T; section?: SectionId }[]) =>
    entries.filter((entry) => isSectionOn(entry.section)).map((entry) => entry.item);

  const navEntries = features.flatMap((f) => inSection(f, f.nav)).sort((a, b) => byOrder(a.item, b.item));

  const routes: RegisteredRoute[] = [];
  for (const feature of features) {
    for (const route of feature.routes ?? []) {
      const clash = routes.find((r) => r.path === route.path);
      if (clash) {
        log.error('A route was skipped: another feature already has it', { feature: feature.id, route: route.path, owner: clash.featureId });
        continue;
      }
      routes.push(feature.section === undefined ? { ...route, featureId: feature.id } : { ...route, featureId: feature.id, section: feature.section });
    }
  }
  routes.sort((a, b) => compareRoutePatterns(a.path, b.path));

  const allCaseTabs: RegisteredCaseTab[] = [];
  for (const feature of features) {
    for (const tab of feature.caseTabs ?? []) {
      if (allCaseTabs.some((t) => t.id === tab.id)) {
        log.error('A case tab was skipped: another feature already has it', { feature: feature.id, tab: tab.id });
        continue;
      }
      const registered: RegisteredCaseTab = { ...tab, render: deferRender(tab.render) };
      if (feature.section !== undefined) registered.section = feature.section;
      allCaseTabs.push(registered);
    }
  }
  allCaseTabs.sort(byOrder);

  const actionEntries = features.flatMap((f) => inSection(f, f.caseListActions)).sort((a, b) => byOrder(a.item, b.item));

  async function loadCalendarEvents(from: string, to: string, options?: CalendarQueryOptions): Promise<CalendarLoadResult> {
    const sources = features.filter((f) => f.calendarEvents && on(f));
    const results = await Promise.allSettled(
      // Wrapped so a source that throws before returning a promise is caught too.
      sources.map(async (f) => (options ? f.calendarEvents!(from, to, options) : f.calendarEvents!(from, to))),
    );
    const events: CalendarEvent[] = [];
    const failed: string[] = [];
    results.forEach((result, i) => {
      const id = sources[i].id;
      if (result.status === 'rejected') {
        log.error('A feature\'s calendar dates could not be loaded', { feature: id, error: describeUnknownError(result.reason) });
        failed.push(id);
      } else if (!Array.isArray(result.value)) {
        log.error('A feature\'s calendar dates were not a list', { feature: id, got: typeof result.value });
        failed.push(id);
      } else {
        events.push(...result.value);
      }
    });
    return { events: events.sort(compareEvents), failed };
  }

  async function runHooks(name: string, hooks: { id: string; run: () => Promise<void> }[]) {
    const results = await Promise.allSettled(hooks.map(async (hook) => hook.run()));
    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        log.error(`A feature's ${name} step failed`, { feature: hooks[i].id, error: describeUnknownError(result.reason) });
      }
    });
  }

  return {
    features,
    get navItems() {
      return visible(navEntries);
    },
    routes,
    get caseTabs() {
      return allCaseTabs.filter((tab) => isSectionOn(tab.section));
    },
    allCaseTabs,
    get caseListActions() {
      return visible(actionEntries);
    },
    loadCalendarEvents,
    collectCalendarEvents: async (from, to) => (await loadCalendarEvents(from, to)).events,
    runCaseFileSavedHooks: (ctx) =>
      runHooks(
        'after-file-saved',
        features.filter((f) => f.onCaseFileSaved && on(f)).map((f) => ({ id: f.id, run: () => f.onCaseFileSaved!(ctx) })),
      ),
    runAppStartHooks: () =>
      runHooks(
        'app-start',
        features.filter((f) => f.onAppStart && on(f)).map((f) => ({ id: f.id, run: () => f.onAppStart!() })),
      ),
  };
}

// Eager, so every feature is in the bundle; read lazily, because a feature's
// index.ts may itself import this file (to call runCaseFileSavedHooks), and
// its `feature` export does not exist until that module has finished loading.
const modules = import.meta.glob<{ feature?: FeatureModule }>('../features/*/index.ts', { eager: true });

let built: Registry | null = null;

function registry(): Registry {
  if (built) return built;
  const candidates = Object.entries(modules)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, module]) => {
      // `module` itself can be missing in the desktop build if a feature is
      // caught in an import loop with this file. Skip it: the rest of the app
      // must still open.
      const feature = (module as { feature?: FeatureModule } | undefined)?.feature;
      if (!feature) appLog.error('A feature did not load', { module: path.replace(/^\.\.\/features\//, '') });
      return feature;
    })
    .filter((feature) => feature !== undefined);
  built = createRegistry(candidates);
  return built;
}

/** Every feature found in src/features/. */
export const getFeatures = () => registry().features;
/** Sidebar items of the sections that are on, by order. */
export const getNavItems = () => registry().navItems;
/** Every route, most specific pattern first. A route of a section that is off has its `section`; the shell checks it. */
export const getRoutes = () => registry().routes;
/** Case tabs of the sections that are on, by order. */
export const getCaseTabs = () => registry().caseTabs;
/** Every case tab, including those of sections that are off, by order. */
export const getAllCaseTabs = () => registry().allCaseTabs;
/** Buttons beside "New case" of the sections that are on, by order. */
export const getCaseListActions = () => registry().caseListActions;

/** The dates of every feature whose section is on, between `from` and `to` (inclusive, `YYYY-MM-DD`), sorted. A failing feature is left out. */
export function collectCalendarEvents(from: string, to: string): Promise<CalendarEvent[]> {
  return registry().collectCalendarEvents(from, to);
}

/** Like `collectCalendarEvents`, and also says which features failed, so a screen can mention it. */
export function loadCalendarEvents(from: string, to: string, options?: CalendarQueryOptions): Promise<CalendarLoadResult> {
  return registry().loadCalendarEvents(from, to, options);
}

/** Runs `onCaseFileSaved` of every feature whose section is on. Never rejects; failures are logged. */
export function runCaseFileSavedHooks(ctx: CaseFileSavedContext): Promise<void> {
  return registry().runCaseFileSavedHooks(ctx);
}

/** Runs `onAppStart` of every feature whose section is on. Never rejects; failures are logged. */
export function runAppStartHooks(): Promise<void> {
  return registry().runAppStartHooks();
}
