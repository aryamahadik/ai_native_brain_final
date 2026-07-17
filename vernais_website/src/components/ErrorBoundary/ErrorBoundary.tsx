import { Component, type ErrorInfo, type ReactNode } from 'react';
import './ErrorBoundary.css';

interface Props {
  children: ReactNode;
}
interface State {
  hasError: boolean;
}

/**
 * App-wide error boundary. Catches render-time errors — most importantly a
 * failed lazy-chunk load after a new deploy (a returning user holding a stale
 * index that points at hashed chunks which no longer exist) — and shows a
 * recoverable reload prompt instead of a blank white screen.
 *
 * Wire `componentDidCatch` to a real error tracker (Sentry, etc.) as the site grows.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('App error boundary caught an error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="app-error" role="alert">
        <div className="app-error__inner">
          <p className="app-error__eyebrow">Something went wrong</p>
          <h1 className="app-error__title">This page hit an error</h1>
          <p className="app-error__sub">
            A newer version may have shipped since you loaded the site. Reloading usually fixes it.
          </p>
          <button className="app-error__btn" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
