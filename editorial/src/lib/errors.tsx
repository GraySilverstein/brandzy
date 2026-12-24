import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[brandzy] unexpected render error', error.name, info.componentStack?.split('\n')[1]?.trim());
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fatal-error" role="alert">
          <img src="/brand/brandzy-logo-official.png" alt="" width="1552" height="1013" />
          <p className="kicker">Something went wrong</p>
          <h1>This page could not be displayed.</h1>
          <p>Please reload the page. If the problem continues, return to the home page.</p>
          <div className="button-row">
            <button type="button" className="btn btn--paper" onClick={() => window.location.reload()}>
              Reload page
            </button>
            <a className="btn btn--ghost-light" href={import.meta.env.BASE_URL || '/'}>
              Go to home
            </a>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
