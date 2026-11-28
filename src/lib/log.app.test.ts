// The log inside the installed app, where each line goes to the log plugin.
// The plugin is replaced here by one that fails in every way it can.

import { afterEach, describe, expect, it, vi } from 'vitest';

const plugin = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock('./env', () => ({ insideApp: true, isPreview: false, isTest: true }));
vi.mock('@tauri-apps/plugin-log', () => plugin);

const { clearSessionLogForTests, log, sessionLogLines } = await import('./log');

afterEach(() => {
  clearSessionLogForTests();
  vi.resetAllMocks();
});

describe('log inside the app', () => {
  it('sends each line to the plugin at its level', () => {
    plugin.info.mockResolvedValue(undefined);
    plugin.error.mockResolvedValue(undefined);
    log.info('App started', { version: '0.2.0' });
    log.error('Uncaught error');
    expect(plugin.info).toHaveBeenCalledWith('App started (version=0.2.0)');
    expect(plugin.error).toHaveBeenCalledWith('Uncaught error');
  });

  it('swallows a plugin call that rejects (a full disk, or no plugin yet)', async () => {
    plugin.warn.mockRejectedValue(new Error('disk full'));
    expect(log.warn('Something')).toBeUndefined();
    // Let the rejection settle: an unhandled one would fail this test run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(plugin.warn).toHaveBeenCalledTimes(1);
    expect(sessionLogLines()).toHaveLength(1);
  });

  it('swallows a plugin call that throws before returning', () => {
    plugin.info.mockImplementation(() => {
      throw new Error('window.__TAURI_INTERNALS__ is undefined');
    });
    expect(() => log.info('Too early')).not.toThrow();
  });

  it('does not wait for the plugin', () => {
    plugin.info.mockReturnValue(new Promise(() => {}));
    const started = Date.now();
    log.info('Never answered');
    expect(Date.now() - started).toBeLessThan(50);
    expect(sessionLogLines()[0]).toContain('Never answered');
  });
});
