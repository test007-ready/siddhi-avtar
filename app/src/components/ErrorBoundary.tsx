import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defense: any render/runtime error in the tree shows a fallback
 * with the real message instead of unmounting the whole app (black screen).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Visible in logcat on-device via the console bridge
    console.error('[Rahu] ErrorBoundary caught:', error.message, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[#0b0f1a] px-6 text-center">
          <div className="text-4xl">⚠️</div>
          <h2 className="text-lg font-semibold text-slate-100">Something went wrong</h2>
          <p className="max-w-sm w-full break-words rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {this.state.error.message}
          </p>
          <button
            className="rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 px-6 py-2.5 text-sm font-medium text-white"
            onClick={() => {
              this.setState({ error: null });
              window.location.reload();
            }}
          >
            Restart Rahu
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
