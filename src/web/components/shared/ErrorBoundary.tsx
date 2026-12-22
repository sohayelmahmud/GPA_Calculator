import { Component, type ReactNode } from 'react';
import ErrorPage from '@/pages/ErrorPage';

// A crashing page must never blank the whole app: show the shared
// 500 error page (embedded in the tab shell) with a way back.
export default class ErrorBoundary extends Component<
  { children: ReactNode; onBack?: () => void; resetKey?: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Page crashed:', error);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorPage
        kind="500"
        embedded
        onBack={() => { this.setState({ failed: false }); this.props.onBack?.(); }}
      />
    );
  }
}
