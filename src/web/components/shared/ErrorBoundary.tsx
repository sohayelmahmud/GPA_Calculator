import { Component, type ReactNode } from 'react';

// A crashing page must never blank the whole app: show a small
// fallback with a way back instead.
export default class ErrorBoundary extends Component<
  { children: ReactNode; onBack?: () => void; resetKey?: string },
  { failed: boolean; message: string }
> {
  state = { failed: false, message: '' };

  static getDerivedStateFromError(error: unknown) {
    return {
      failed: true,
      message: error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? ''),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Page crashed:', error);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false, message: '' });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="pb-24 pt-6">
        <div className="rounded-2xl border border-[#e7e8e3] bg-white p-5">
          <p className="text-sm font-bold text-[#172235]">This page hit a problem</p>
          <p className="mt-1 text-xs text-[#667085]">
            Nothing is lost. Go back and try again, or reload the app.
          </p>
          {this.state.message && (
            <p className="mt-2 break-words font-mono text-[11px] text-[#98a2b3]">{this.state.message}</p>
          )}
          <div className="mt-4 flex gap-4">
            {this.props.onBack && (
              <button
                type="button"
                onClick={() => { this.setState({ failed: false, message: '' }); this.props.onBack?.(); }}
                className="text-sm font-bold text-[#16336d]"
                style={{ minHeight: 0 }}
              >
                Go back
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="text-sm font-semibold text-red-600"
              style={{ minHeight: 0 }}
            >
              Reload
            </button>
          </div>
        </div>
      </main>
    );
  }
}
