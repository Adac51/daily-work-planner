import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let display = error.message || 'Something unexpected happened.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed && typeof parsed.error === 'string') {
        display = parsed.error;
      }
    } catch {
      // plain error message
    }
    return { hasError: true, message: display };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F4F5F7] px-4 py-12 text-[#1F2937] dark:bg-[#121417] dark:text-[#F3F4F6]">
          <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] bg-white p-6 dark:border-[#2E333B] dark:bg-[#1C1F24]">
            <h1 className="text-xl font-bold text-[#1F2937] dark:text-[#F3F4F6]">
              Sync connection issue
            </h1>
            <p className="mt-2 text-sm text-[#6B7280] dark:text-[#9CA3AF]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 min-h-[44px] w-full rounded-lg bg-[#0F2A44] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173A5C]"
            >
              Reload Planner
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
