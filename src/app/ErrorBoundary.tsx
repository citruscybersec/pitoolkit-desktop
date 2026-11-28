import { Component, type ErrorInfo, type ReactNode } from 'react';

import { ReportProblemButton, SupportFileButton } from '../features/support';
import { currentRoute, describeUnknownError, log, stackFrames } from '../lib/log';
import { parseHash } from './router';

interface Props {
  /** Names what failed, for the message: "This screen", "The Files section". */
  what: string;
  children: ReactNode;
}

interface State {
  error: unknown;
  /** The route (path, without its query) where it failed. */
  failedAt: string | null;
}

const currentPath = () => (typeof window === 'undefined' ? '/' : parseHash(window.location.hash).path);

/** The component names from React's component stack, innermost first: where in the screen it failed. */
export function componentNames(stack: string | null | undefined, count = 5): string {
  const names: string[] = [];
  for (const line of (stack ?? '').split('\n')) {
    const match = /^\s*(?:at\s+)?([A-Z][\w$.]*)/.exec(line);
    if (match) names.push(match[1]);
    if (names.length === count) break;
  }
  return names.join(' < ');
}

/**
 * Catches a crash while drawing a screen or case section, so one feature's
 * fault shows a message instead of a blank window, and the sidebar and other
 * sections keep working. The crash is logged (its kind and where, never a
 * record's text).
 *
 * It starts afresh when the route changes, so moving to another screen or
 * tab never leaves a dead area behind; giving it a `key` that changes with
 * the route does the same. "Try again" draws the failed part again.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, failedAt: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error('Unknown error'), failedAt: currentPath() };
  }

  componentDidMount() {
    window.addEventListener('hashchange', this.onRouteChange);
  }

  componentWillUnmount() {
    window.removeEventListener('hashchange', this.onRouteChange);
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    log.error(`${this.props.what} failed to display`, {
      error: describeUnknownError(error),
      at: stackFrames(error),
      components: componentNames(info.componentStack),
      route: currentRoute(),
    });
  }

  private onRouteChange = () => {
    if (this.state.error !== null && currentPath() !== this.state.failedAt) this.reset();
  };

  /** Draws the children again. */
  reset = () => {
    this.setState({ error: null, failedAt: null });
  };

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="callout callout-warning" role="alert">
        <div className="callout-body">
          <p>
            <strong>{this.props.what} ran into a problem and could not be shown.</strong>
          </p>
          <p>
            Nothing you saved has been lost: this was a problem drawing the screen, which does not change your records.
            Try again, or go to another screen. If it keeps happening, reload the app, or report the problem: PIToolkit
            helps you save a support file and email it.
          </p>
          <div className="actions">
            <button type="button" className="button button-primary" onClick={this.reset}>
              Try again
            </button>
            <button type="button" className="button button-secondary" onClick={() => window.location.reload()}>
              Reload the app
            </button>
            <QuietSupportButton />
          </div>
        </div>
      </div>
    );
  }
}

/** The support file and report buttons, which must not themselves be able to break the error screen. */
class QuietSupportButton extends Component<{ children?: never }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    log.error('The support file button failed to display', { error: describeUnknownError(error) });
  }
  render() {
    return this.state.failed ? null : (
      <>
        <ReportProblemButton />
        <SupportFileButton />
      </>
    );
  }
}
