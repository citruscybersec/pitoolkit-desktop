import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { GateSupportFile, RestoreFromBackup, StartupCheck } from '../features/datasafety';
import { FirstStartGuide, useFirstStartGate } from '../features/firststart';
import { LockGate, useLockNotice, useRestartCount } from '../features/lock';
import { ReportProblemButton, SupportFileButton } from '../features/support';
import { CaseFilesStatus } from '../features/storage';
import { startUpdateCheck, UpdateStatus } from '../features/updates-app';
import { operatingSystem, webviewVersion } from '../features/support/system';
import { WhatsNew } from '../features/whatsnew';

import { DbError, getDb } from '../lib/db';
import { isPreview } from '../lib/env';
import { errorMessage } from '../lib/errors';
import { log } from '../lib/log';
import { isSectionOn, loadSections, useSectionsOff } from '../lib/sections';
import { BrandMark, Card } from '../ui';
import { installCrashHandlers } from './crashHandlers';
import { ErrorBoundary } from './ErrorBoundary';
import { setNavLabelSource } from './history';
import { SectionOffScreen } from './SectionOff';
import { versionLabel } from './versionLabel';
import { getNavItems, getRoutes, runAppStartHooks } from './registry';
import { Link, matchPath, navigate, useRoute } from './router';

// Back links name the sidebar screen they return to.
setNavLabelSource(getNavItems);

// Uncaught errors are logged from the moment the shell is loaded.
if (typeof window !== 'undefined') installCrashHandlers();

// Once per page load, even though React's development mode runs effects twice.
let startHooksRun = false;
let startLogged = false;

/** What the password's start-up screens offer from data safety: a restore, and the support file. */
const GATE_EXTRAS = { restore: <RestoreFromBackup />, support: <GateSupportFile /> };

/** Logs the app's start with its versions. Not awaited by anything. */
async function logStart(): Promise<void> {
  const [system, webview] = await Promise.all([operatingSystem(), webviewVersion()]);
  log.info('App started', { version: __APP_VERSION__, system: system ?? 'unknown', webview: webview ?? 'unknown' });
}

/**
 * Preview only: `?simulate=database-fails` shows the screen for records that
 * cannot be opened. (The start-up check's own `?simulate=` values are read
 * by the start-up check; it ignores this one and carries on.)
 */
function openRecords(): Promise<unknown> {
  if (isPreview && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('simulate') === 'database-fails') {
    return Promise.reject(
      new DbError(
        'The records database could not be opened. Simulated: preview pretends the file is locked. Close the app and open it again. If this keeps happening, restart the computer.',
      ),
    );
  }
  return getDb();
}

export function App() {
  // Preview restarts in memory (after a password is set or removed): every
  // screen then starts again from the beginning, as the installed app does.
  return <Start key={useRestartCount()} />;
}

function Start() {
  // The password comes first, when the records are protected; then the
  // start-up check, which needs the records' key to judge them.
  const [lockPassed, setLockPassed] = useState(false);
  const onLockPassed = useCallback(() => setLockPassed(true), []);
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => {
    log.info('Start-up check done; opening the app');
    // Which sections are off is known before the sidebar is drawn, so a
    // section that is off never shows for a moment. It never fails: if it
    // cannot be read, every section shows and opening the records below
    // explains the problem.
    void loadSections().then(() => setReady(true));
  }, []);

  useEffect(() => {
    if (startLogged) return;
    startLogged = true;
    void logStart();
  }, []);

  // A file dropped anywhere outside a drop area would otherwise make the
  // window navigate away to that file.
  useEffect(() => {
    const block = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  // The start-up check runs before anything opens the database. It shows a
  // screen only when there is something to say (a restore, an upgrade, a
  // database from a newer version); otherwise the app opens straight away.
  if (!lockPassed) return <LockGate onOpen={onLockPassed} extras={GATE_EXTRAS} />;
  return ready ? <Shell /> : <StartupCheck onReady={onReady} />;
}

function Shell() {
  const { path } = useRoute();
  // Redrawn when a section is switched on or off, so the sidebar, the case
  // tabs and every screen follow at once.
  useSectionsOff();

  // A new screen starts at its top. The main area is the one thing that
  // scrolls, so without this a screen opened from the bottom of a long form
  // would appear scrolled part-way down, its heading out of sight.
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [path]);
  const [dbError, setDbError] = useState<string | null>(null);
  const [dbReady, setDbReady] = useState(false);
  const [dbAttempt, setDbAttempt] = useState(0);
  const navItems = getNavItems();
  const home = navItems[0]?.path ?? null;
  // The first-start guide, decided once the records are open.
  const firstStart = useFirstStartGate(dbReady);
  // A one-time notice after the password was turned on or off, once the
  // records have opened: before the guide and "What's new".
  const lockNotice = useLockNotice(dbReady);

  // Open the database up front, so a problem is explained once, clearly,
  // rather than by every screen. Features' start-up work runs after it opens.
  useEffect(() => {
    let cancelled = false;
    openRecords()
      .then(() => {
        if (cancelled) return;
        setDbError(null);
        setDbReady(true);
        if (!startHooksRun) {
          startHooksRun = true;
          void runAppStartHooks();
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setDbError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [dbAttempt]);

  useEffect(() => {
    if (path === '/' && home) navigate(home, { replace: true });
  }, [path, home]);

  const current = navItems
    .filter((item) => path === item.path || path.startsWith(`${item.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];

  let screen: ReactNode = null;
  if (path !== '/') {
    for (const route of getRoutes()) {
      const params = matchPath(route.path, path);
      if (params) {
        screen =
          route.section !== undefined && !isSectionOn(route.section) ? (
            <SectionOffScreen
              key={path}
              section={route.section}
              home={home ? { to: home, label: navItems[0].label } : null}
            />
          ) : (
            <ErrorBoundary key={path} what="This screen">
              <RouteView render={route.render} params={params} />
            </ErrorBoundary>
          );
        break;
      }
    }
    screen ??= <NotFound home={home} />;
  }

  if (dbError !== null) {
    return <RecordsCannotOpen message={dbError} onRetry={() => setDbAttempt((n) => n + 1)} />;
  }

  if (lockNotice !== null) return lockNotice;

  // On a new install (or when asked for in Settings) the guide comes first,
  // in the whole window, in place of the app's screens.
  if (firstStart.state === 'showing') return <FirstStartGuide onClose={firstStart.close} />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="wordmark">
          <BrandMark />
          PIToolkit
        </div>
        <nav aria-label="Main">
          {navItems.map((item) => (
            <Link
              key={item.path}
              to={item.path}
              className="sidebar-item"
              aria-current={item === current ? 'page' : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        {/* The status area: whether the case files can be reached, an update
            when there is one, and the version. */}
        <div className="sidebar-status">
          {dbReady && <CaseFilesStatus />}
          <UpdateStatus />
          <p className="sidebar-note">{versionLabel(__APP_VERSION__)}</p>
        </div>
      </aside>

      <main className="main" ref={mainRef}>
        {isPreview && (
          <p className="callout callout-info" role="status">
            Preview mode. This is running in a browser, so nothing is saved and folders are simulated. Install the app to
            use real folders.
          </p>
        )}

        {screen}
      </main>
      {/* Only once the records are open and the set-up guide has been decided
          against, finished or skipped, so it never covers the start-up screens
          or the guide. The update check waits for it, so it never comes during
          the start-up checks, a restore, the guide, or the "What's new" note. */}
      {dbReady && firstStart.settled && <WhatsNew onSettled={startUpdateCheck} />}
    </div>
  );
}

/** Calls the route's render function inside the error boundary, so a render function that throws is caught too. */
function RouteView({ render, params }: { render: (params: Record<string, string>) => ReactNode; params: Record<string, string> }) {
  return <>{render(params)}</>;
}

/** The whole window, when the records database cannot be opened. The support file works without it. */
function RecordsCannotOpen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="datasafety-gate">
      {isPreview && (
        <p className="callout callout-info" role="status">
          Preview mode. Nothing here touches a real records file.
        </p>
      )}
      <Card className="datasafety-gate-card" role="alert">
        <div className="wordmark datasafety-wordmark">
          <BrandMark />
          PIToolkit
        </div>
        <h1>PIToolkit cannot open your records</h1>
        <p>{message}</p>
        <p>
          Your records are still in their file on this computer: PIToolkit does not delete them. Try again, or close
          PIToolkit and open it again. If this keeps happening, save a support file and send it to whoever helps you with
          PIToolkit. It describes the problem without any of your records.
        </p>
        <div className="actions">
          <button type="button" className="button button-primary" onClick={onRetry}>
            Try again
          </button>
          <SupportFileButton />
          <ReportProblemButton />
        </div>
      </Card>
    </main>
  );
}

function NotFound({ home }: { home: string | null }) {
  const label = getNavItems()[0]?.label;
  return (
    <section className="not-found">
      <header className="page-header">
        <h1>Page not found</h1>
      </header>
      <p>There is nothing at this address. It may be an old link, or a part of the app that is not installed.</p>
      {home && (
        <Link to={home} className="button button-primary">
          Go to {label}
        </Link>
      )}
    </section>
  );
}
