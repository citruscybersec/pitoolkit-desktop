// Uncaught errors in the screens: an exception nothing caught, and a promise
// rejected with nothing to handle it. Both are logged, in the words of
// describeUnknownError (no record text), with where in the code it happened.
// The PI sees nothing extra: a screen that broke shows its own error screen
// through ErrorBoundary.

import { currentRoute, describeUnknownError, log, stackFrames } from '../lib/log';

let installed = false;

/** Starts logging uncaught errors. Safe to call more than once. Returns a function that stops it (for tests). */
export function installCrashHandlers(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  if (installed) return () => {};
  installed = true;

  const onError = (event: Event) => {
    const error = (event as ErrorEvent).error ?? (event as ErrorEvent).message;
    log.error('Uncaught error', { error: describeUnknownError(error), at: stackFrames(error), route: currentRoute() });
  };
  const onRejection = (event: Event) => {
    const reason = (event as PromiseRejectionEvent).reason;
    log.error('Unhandled rejected promise', { error: describeUnknownError(reason), at: stackFrames(reason), route: currentRoute() });
  };

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
    installed = false;
  };
}
