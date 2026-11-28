import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';

import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// The feature registry is loaded before the shell on purpose. Every feature
// then finishes loading before anything reads the registry, whatever imports
// what. Keep this line above the App import.
import './app/registry';

import { App } from './app/App';

/**
 * The last line of defence. If the shell itself fails while starting, the
 * window must say so instead of staying blank. It uses no component from the
 * app, because whatever failed may be one of them.
 */
class StartFailure extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    // The type of error only; a message could carry something typed by the user.
    console.error('PIToolkit could not start:', error instanceof Error ? error.name : 'unknown error');
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ maxWidth: 560, margin: '80px auto', padding: 24, fontFamily: 'system-ui, sans-serif', lineHeight: 1.5 }}>
        <h1 style={{ fontSize: 22, margin: '0 0 12px' }}>PIToolkit could not start</h1>
        <p>Nothing has been changed. Your records and case files are where they were.</p>
        <p>Close PIToolkit and open it again. If you see this again, install the version you had before, and tell whoever looks after PIToolkit for you which version showed this message: {__APP_VERSION__}.</p>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: '8px 16px', fontSize: 14 }}>
          Try again
        </button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StartFailure>
      <App />
    </StartFailure>
  </StrictMode>,
);
