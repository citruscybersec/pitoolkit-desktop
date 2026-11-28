import { afterEach, describe, expect, it, vi } from 'vitest';

import { clearSessionLogForTests, sessionLogLines } from '../lib/log';
import { installCrashHandlers } from './crashHandlers';

function fakeWindow() {
  const listeners = new Map<string, (event: Event) => void>();
  return {
    listeners,
    addEventListener: (type: string, fn: (event: Event) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
}

afterEach(() => {
  clearSessionLogForTests();
  vi.restoreAllMocks();
});

describe('uncaught errors', () => {
  it('are logged, with the kind of error and where, but not a message a feature wrote', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const target = fakeWindow();
    const stop = installCrashHandlers(target as unknown as Window);

    const typeError = new TypeError('Cannot read properties of null (reading "title")');
    typeError.stack = 'TypeError: x\n    at CaseHeader (http://tauri.localhost/assets/index-AbC.js:4:5)';
    target.listeners.get('error')!({ error: typeError, message: typeError.message } as unknown as Event);
    target.listeners.get('unhandledrejection')!({ reason: new Error('Invoice for Zebulon Quartermaine failed') } as unknown as Event);

    const [first, second] = sessionLogLines();
    expect(first).toContain('Uncaught error (error=TypeError: Cannot read properties of null (reading …)');
    expect(first).toContain('at=CaseHeader index-AbC.js:4:5');
    expect(second).toContain('Unhandled rejected promise');
    expect(second).not.toContain('Quartermaine');

    // Installed once; stopping removes the listeners.
    expect(installCrashHandlers(target as unknown as Window)).toBeTypeOf('function');
    stop();
    expect(target.listeners.size).toBe(0);
  });
});
