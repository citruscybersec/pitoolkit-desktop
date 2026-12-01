// Sections switched off in Settings: the registry leaves out exactly what
// belongs to them, and with every section on the app is as it always was.

import { afterEach, describe, expect, it } from 'vitest';

import { SECTIONS, setSectionsOffForTests, type SectionId } from '../lib/sections';
import type { CalendarEvent, CaseFileSavedContext, FeatureModule } from '../shared/feature';
import { createRegistry, getCaseListActions, getCaseTabs, getFeatures, getNavItems, getRoutes } from './registry';

afterEach(() => setSectionsOffForTests([]));

const quiet = { error: () => undefined };

// What the app has with every section on: the sidebar, the case tabs and the
// buttons beside "New case", with their order, and which features supply
// dates and hooks. A change here changes what every PI sees.
const ALL_NAV = ['5 Today /today', '10 Cases /cases', '20 Contacts /contacts', '25 Service of process /service', '30 Calendar /calendar', '40 Billing /billing', '80 Export /export', '90 Settings /settings'];
const ALL_TABS = ['10 overview Overview', '15 people People', '20 files Files', '25 emails Emails', '30 tasks Tasks', '40 service Service of process', '50 surveillance Surveillance', '60 evidence Evidence', '70 billing Time & billing', '80 updates Updates', '90 documents Documents'];
const ALL_ACTIONS = ['10 New case from email /intake'];
const ALL_CALENDAR = ['calendar', 'service', 'tasks', 'updates'];
const ALL_FILE_HOOKS = ['intake'];

/** What each section takes away when it is off. */
const REMOVED: Record<SectionId, { nav?: string[]; tabs?: string[]; actions?: string[]; calendar?: string[]; fileHooks?: string[] }> = {
  service: { nav: ['25 Service of process /service'], tabs: ['40 service Service of process'], calendar: ['service'] },
  surveillance: { tabs: ['50 surveillance Surveillance'] },
  evidence: { tabs: ['60 evidence Evidence'] },
  emails: { tabs: ['25 emails Emails'], actions: ['10 New case from email /intake'], fileHooks: ['intake'] },
  billing: { nav: ['40 Billing /billing'], tabs: ['70 billing Time & billing'] },
  updates: { tabs: ['80 updates Updates'], calendar: ['updates'] },
  documents: { tabs: ['90 documents Documents'] },
  export: { nav: ['80 Export /export'] },
};

const without = (all: string[], removed: string[] = []) => all.filter((item) => !removed.includes(item));

/** The real features, with each calendar source and hook replaced by one that says it ran. */
function instrumented() {
  const ran: string[] = [];
  const features: FeatureModule[] = getFeatures().map((feature) => ({
    ...feature,
    calendarEvents: feature.calendarEvents
      ? async (): Promise<CalendarEvent[]> => [{ id: `${feature.id}-1`, date: '2026-11-02', title: feature.id, kind: 'event' }]
      : undefined,
    onCaseFileSaved: feature.onCaseFileSaved
      ? async () => {
          ran.push(`file:${feature.id}`);
        }
      : undefined,
    onAppStart: feature.onAppStart
      ? async () => {
          ran.push(`start:${feature.id}`);
        }
      : undefined,
  }));
  return { features, ran };
}

const ctx = { caseId: 1, folderPath: 'Z:\\Cases\\A', file: { name: 'a.eml' }, bytes: new Uint8Array() } as unknown as CaseFileSavedContext;

async function snapshot(off: readonly SectionId[]) {
  const { features, ran } = instrumented();
  const registry = createRegistry(features, quiet, (section) => section === undefined || !off.includes(section));
  const calendar = (await registry.loadCalendarEvents('2026-11-01', '2026-11-30')).events.map((event) => event.title).sort();
  await registry.runCaseFileSavedHooks(ctx);
  await registry.runAppStartHooks();
  return {
    nav: registry.navItems.map((item) => `${item.order} ${item.label} ${item.path}`),
    tabs: registry.caseTabs.map((tab) => `${tab.order} ${tab.id} ${tab.label}`),
    actions: registry.caseListActions.map((action) => `${action.order} ${action.label} ${action.path}`),
    calendar,
    fileHooks: ran.filter((run) => run.startsWith('file:')).map((run) => run.slice(5)),
    startHooks: ran.filter((run) => run.startsWith('start:')),
    routes: registry.routes.map((route) => route.path),
    allTabs: registry.allCaseTabs.map((tab) => tab.id),
  };
}

describe('with every section on', () => {
  it('the app has exactly what it had before sections existed', async () => {
    expect(getNavItems().map((item) => `${item.order} ${item.label} ${item.path}`)).toEqual(ALL_NAV);
    expect(getCaseTabs().map((tab) => `${tab.order} ${tab.id} ${tab.label}`)).toEqual(ALL_TABS);
    expect(getCaseListActions().map((action) => `${action.order} ${action.label} ${action.path}`)).toEqual(ALL_ACTIONS);
    const all = await snapshot([]);
    expect(all.nav).toEqual(ALL_NAV);
    expect(all.tabs).toEqual(ALL_TABS);
    expect(all.actions).toEqual(ALL_ACTIONS);
    expect(all.calendar).toEqual(ALL_CALENDAR);
    expect(all.fileHooks).toEqual(ALL_FILE_HOOKS);
    expect(all.startHooks).toEqual([]);
  });
});

describe('with one section off', () => {
  it.each(SECTIONS.map((section) => section.id))('%s: exactly its parts disappear, and nothing else changes', async (id) => {
    const removed = REMOVED[id];
    const got = await snapshot([id]);
    expect(got.nav).toEqual(without(ALL_NAV, removed.nav));
    expect(got.tabs).toEqual(without(ALL_TABS, removed.tabs));
    expect(got.actions).toEqual(without(ALL_ACTIONS, removed.actions));
    expect(got.calendar).toEqual(without(ALL_CALENDAR, removed.calendar));
    expect(got.fileHooks).toEqual(without(ALL_FILE_HOOKS, removed.fileHooks));
    // Every route and tab is still known, so an old link can say the section is off.
    const all = await snapshot([]);
    expect(got.routes).toEqual(all.routes);
    expect(got.allTabs).toEqual(all.allTabs);
  });

  it('every section takes something away, so none is a switch that does nothing', () => {
    for (const section of SECTIONS) {
      const removed = REMOVED[section.id];
      expect(Object.values(removed).flat().length).toBeGreaterThan(0);
    }
  });
});

describe('with every section that can be off switched off', () => {
  it('leaves what is always on, in its order', async () => {
    const got = await snapshot(SECTIONS.map((section) => section.id));
    expect(got.nav).toEqual(['5 Today /today', '10 Cases /cases', '20 Contacts /contacts', '30 Calendar /calendar', '90 Settings /settings']);
    expect(got.tabs).toEqual(['10 overview Overview', '15 people People', '20 files Files', '30 tasks Tasks']);
    expect(got.actions).toEqual([]);
    expect(got.calendar).toEqual(['calendar', 'tasks']);
    expect(got.fileHooks).toEqual([]);
  });
});

describe('the app registry', () => {
  it('follows a change at once, with no restart', () => {
    setSectionsOffForTests(['billing', 'export']);
    expect(getNavItems().map((item) => item.label)).toEqual(['Today', 'Cases', 'Contacts', 'Service of process', 'Calendar', 'Settings']);
    expect(getCaseTabs().some((tab) => tab.id === 'billing')).toBe(false);
    setSectionsOffForTests([]);
    expect(getNavItems().map((item) => `${item.order} ${item.label} ${item.path}`)).toEqual(ALL_NAV);
  });

  it('marks each route of a section with that section, and the rest with none', () => {
    const sectionOf = (path: string) => getRoutes().find((route) => route.path === path)?.section;
    expect(sectionOf('/billing')).toBe('billing');
    expect(sectionOf('/billing/invoices/:invoiceId')).toBe('billing');
    expect(sectionOf('/service/:jobId')).toBe('service');
    expect(sectionOf('/surveillance/:sessionId')).toBe('surveillance');
    expect(sectionOf('/evidence/:evidenceId')).toBe('evidence');
    expect(sectionOf('/intake')).toBe('emails');
    expect(sectionOf('/export')).toBe('export');
    for (const path of ['/today', '/cases', '/cases/:caseId/:tabId', '/contacts', '/calendar', '/settings', '/whats-new']) {
      expect(sectionOf(path)).toBeUndefined();
    }
  });
});
