// Where the screens are running.

/** True inside the installed desktop app; false in a browser or in tests. */
export const insideApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** True when running in a browser with simulated folders and no saved data. */
export const isPreview = !insideApp;

/** True inside a test run. */
export const isTest = import.meta.env.MODE === 'test';
