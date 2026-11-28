import { describe, expect, it, vi } from 'vitest';

import { clearSessionLogForTests, sessionLogLines } from '../lib/log';
import type { CalendarEvent, FeatureModule } from '../shared/feature';
import { createRegistry, getCaseTabs, getFeatures, getNavItems, getRoutes } from './registry';

const quietLog = () => ({ error: vi.fn() });

const event = (id: string, date: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  date,
  title: id,
  kind: 'event',
  ...extra,
});

const savedCtx = {
  caseId: 1,
  folderPath: 'Z:\\Cases\\A',
  file: { name: 'a.msg', path: 'Z:\\Cases\\A\\a.msg', size: 3 },
  bytes: new Uint8Array([1, 2, 3]),
};

describe('createRegistry', () => {
  it('sorts nav items, case tabs and case-list actions by order', () => {
    const registry = createRegistry(
      [
        {
          id: 'b',
          nav: [{ label: 'Settings', path: '/settings', order: 90 }],
          caseTabs: [{ id: 'files', label: 'Files', order: 20, render: () => null }],
          caseListActions: [{ label: 'Import', path: '/import', order: 20 }],
        },
        {
          id: 'a',
          nav: [
            { label: 'Today', path: '/today', order: 5 },
            { label: 'Cases', path: '/cases', order: 10 },
          ],
          caseTabs: [{ id: 'overview', label: 'Overview', order: 10, render: () => null }],
          caseListActions: [{ label: 'New case from email', path: '/intake', order: 10 }],
        },
      ] satisfies FeatureModule[],
      quietLog(),
    );
    expect(registry.navItems.map((n) => n.label)).toEqual(['Today', 'Cases', 'Settings']);
    expect(registry.caseTabs.map((t) => t.id)).toEqual(['overview', 'files']);
    expect(registry.caseListActions.map((a) => a.label)).toEqual(['New case from email', 'Import']);
  });

  it('puts fixed paths before parameters, so /contacts/new is not read as an id', () => {
    const registry = createRegistry(
      [
        {
          id: 'contacts',
          routes: [
            { path: '/contacts/:id', render: () => null },
            { path: '/contacts', render: () => null },
            { path: '/contacts/new', render: () => null },
          ],
        },
      ],
      quietLog(),
    );
    expect(registry.routes.map((r) => r.path)).toEqual(['/contacts/new', '/contacts/:id', '/contacts']);
    expect(registry.routes.every((r) => r.featureId === 'contacts')).toBe(true);
  });

  it('skips a feature without an id, a duplicate feature, and clashing routes and tabs, and says so', () => {
    const log = quietLog();
    const registry = createRegistry(
      [
        undefined,
        { nav: [] },
        { id: 'one', routes: [{ path: '/x', render: () => 'one' }], caseTabs: [{ id: 't', label: 'T', order: 1, render: () => null }] },
        { id: 'one', nav: [{ label: 'Dup', path: '/dup', order: 1 }] },
        { id: 'two', routes: [{ path: '/x', render: () => 'two' }], caseTabs: [{ id: 't', label: 'T2', order: 2, render: () => null }] },
      ],
      log,
    );
    expect(registry.features.map((f) => f.id)).toEqual(['one', 'two']);
    expect(registry.navItems).toEqual([]);
    expect(registry.routes.map((r) => r.render({}))).toEqual(['one']);
    expect(registry.caseTabs.map((t) => t.label)).toEqual(['T']);
    expect(log.error).toHaveBeenCalledTimes(5);
  });

  it('collects calendar events from every feature, sorted, and survives one that fails', async () => {
    const log = quietLog();
    const asked: [string, string][] = [];
    const registry = createRegistry(
      [
        {
          id: 'tasks',
          calendarEvents: async (from, to) => {
            asked.push([from, to]);
            return [event('task-2', '2026-11-28', { time: '09:00' }), event('task-1', '2026-11-27')];
          },
        },
        { id: 'broken', calendarEvents: async () => Promise.reject(new Error('database gone')) },
        {
          id: 'throws',
          calendarEvents: () => {
            throw new Error('before any promise');
          },
        },
        { id: 'wrong', calendarEvents: async () => 'not a list' as unknown as CalendarEvent[] },
        { id: 'calendar', calendarEvents: async () => [event('cal-1', '2026-11-28'), event('cal-2', '2026-11-28', { time: '08:30' })] },
        { id: 'quiet' },
      ],
      log,
    );

    const result = await registry.loadCalendarEvents('2026-11-27', '2026-11-30');
    expect(result.events.map((e) => e.id)).toEqual(['task-1', 'cal-1', 'cal-2', 'task-2']);
    expect(result.failed).toEqual(['broken', 'throws', 'wrong']);
    expect(asked).toEqual([['2026-11-27', '2026-11-30']]);
    expect((await registry.collectCalendarEvents('2026-11-27', '2026-11-30')).map((e) => e.id)).toEqual(
      result.events.map((e) => e.id),
    );
    expect(log.error).toHaveBeenCalled();
  });

  it('runs every file-saved hook with the same details, even when one fails', async () => {
    const log = quietLog();
    const seen: unknown[] = [];
    const registry = createRegistry(
      [
        { id: 'first', onCaseFileSaved: async (ctx) => void seen.push(['first', ctx]) },
        {
          id: 'bad',
          onCaseFileSaved: () => {
            throw new Error('cannot read');
          },
        },
        { id: 'rejects', onCaseFileSaved: async () => Promise.reject('plain string') },
        { id: 'last', onCaseFileSaved: async (ctx) => void seen.push(['last', ctx]) },
      ],
      log,
    );
    await expect(registry.runCaseFileSavedHooks(savedCtx)).resolves.toBeUndefined();
    expect(seen).toEqual([
      ['first', savedCtx],
      ['last', savedCtx],
    ]);
    expect(log.error).toHaveBeenCalledTimes(2);
  });

  it('runs every app-start hook and never rejects', async () => {
    const log = quietLog();
    const ran: string[] = [];
    const registry = createRegistry(
      [
        { id: 'backup', onAppStart: async () => Promise.reject(new Error('drive offline')) },
        { id: 'other', onAppStart: async () => void ran.push('other') },
      ],
      log,
    );
    await expect(registry.runAppStartHooks()).resolves.toBeUndefined();
    expect(ran).toEqual(['other']);
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});

describe('failures reach the app log', () => {
  it('names the feature and never the content', async () => {
    clearSessionLogForTests();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = createRegistry([
      { id: 'backup', onAppStart: async () => Promise.reject(new Error('Backup of Zebulon Quartermaine failed')) },
      {
        id: 'tasks',
        calendarEvents: async () => {
          const record: { title?: { trim(): string } } = {};
          return [event(record.title!.trim(), '2026-11-27')];
        },
      },
      { id: 'evidence', onCaseFileSaved: async () => Promise.reject(new TypeError('Unknown file Ashgrove.pdf')) },
      { id: 'billing', calendarEvents: async () => 'Philomena' as unknown as CalendarEvent[] },
    ]);
    await registry.runAppStartHooks();
    await registry.loadCalendarEvents('2026-11-27', '2026-11-30');
    await registry.runCaseFileSavedHooks(savedCtx);
    const lines = sessionLogLines().join('\n');
    expect(lines).toContain("A feature's app-start step failed (feature=backup, error=Error (message withheld))");
    expect(lines).toContain(
      "A feature's calendar dates could not be loaded (feature=tasks, error=TypeError: Cannot read properties of undefined (reading …))",
    );
    expect(lines).toContain("A feature's after-file-saved step failed (feature=evidence, error=TypeError (message withheld))");
    expect(lines).toContain("A feature's calendar dates were not a list (feature=billing, got=string)");
    for (const secret of ['Zebulon', 'Quartermaine', 'Ashgrove', 'Philomena', 'a.msg']) expect(lines).not.toContain(secret);
    // The console is not where these go.
    expect(quiet.mock.calls.every((call) => String(call[0]).startsWith('[log]'))).toBe(true);
    quiet.mockRestore();
  });
});

describe('the app registry', () => {
  it('finds the features in src/features', () => {
    expect(getFeatures().map((f) => f.id)).toContain('cases');
    expect(getNavItems().some((n) => n.path === '/cases')).toBe(true);
    expect(getRoutes().some((r) => r.path === '/cases/:caseId/:tabId')).toBe(true);
    // Other features add tabs between these two, so check their order, not their position.
    const tabIds = getCaseTabs().map((t) => t.id);
    expect(tabIds[0]).toBe('overview');
    expect(tabIds).toContain('files');
    expect(tabIds.indexOf('overview')).toBeLessThan(tabIds.indexOf('files'));
  });
});
