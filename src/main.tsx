import { StrictMode, Component, Suspense, type ReactNode, type ErrorInfo } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/outfit';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
// Real bold cuts for readouts styled `font-mono font-semibold|bold|extrabold` (otherwise synthesised).
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/jetbrains-mono/800.css';
import './index.css';
import App from './App.tsx';
import { LazyDownloadsWindow } from './views/downloads/LazyDownloadsWindow';
import { applyStoredTypography } from './utils/typography';
import { installGlobalErrorHandlers, reportFrontendError } from './utils/frontendErrorLogger';
import { exportDiagnosticLogs, getDiagnosticReport } from './types/diagnostics';

/**
 * Applies the user's saved UI scale to the document root *before* React mounts,
 * so frame 1 paints at the correct zoom level with no post-mount rescale jump.
 */
function applyStoredUiScale(): void {
  try {
    const saved = localStorage.getItem('auralune_ui_scale');
    if (saved) {
      const parsed = parseFloat(saved);
      if (!isNaN(parsed) && parsed >= 0.85 && parsed <= 1.45) {
        document.documentElement.style.zoom = String(parsed);
      }
    }
  } catch {
    // localStorage unavailable — useThemeManager will apply the default on mount.
  }
}

applyStoredUiScale();
applyStoredTypography();
installGlobalErrorHandlers();

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  reportStatus: string | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null, reportStatus: null };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('FATAL REACT ERROR:', error, errorInfo);
    reportFrontendError('react.error_boundary', error, errorInfo.componentStack ?? undefined);
    this.setState({ error, errorInfo });
  }

  private handleCopyReport = async () => {
    const fallback = [
      '=== Aura-Lune UI Crash Report ===',
      `${this.state.error?.name ?? 'Error'}: ${this.state.error?.message ?? 'Unknown error'}`,
      this.state.error?.stack ?? '',
      this.state.errorInfo?.componentStack ?? '',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const report = await getDiagnosticReport(true).catch(() => fallback);
      await navigator.clipboard.writeText(report);
      this.setState({ reportStatus: 'Copied error report to clipboard.' });
    } catch {
      this.setState({ reportStatus: 'Could not copy report to clipboard.' });
    }
  };

  private handleExportLogs = async () => {
    try {
      const savedPath = await exportDiagnosticLogs();
      if (savedPath) {
        this.setState({ reportStatus: `Saved diagnostic logs to: ${savedPath}` });
      }
    } catch {
      this.setState({ reportStatus: 'Could not export diagnostic logs.' });
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="relative z-140 min-h-screen overflow-y-auto bg-deep/95 p-8 font-mono text-fg">
          <h2 className="mb-3 text-2xl text-accent-pink">Auralune UI Runtime Error</h2>
          <div className="mb-4 rounded-xl border border-accent-red/35 bg-accent-red/15 p-4 text-md text-fg">
            <strong>{this.state.error?.name}: </strong>
            {this.state.error?.message}
          </div>
          {this.state.error?.stack && (
            <pre className="mb-4 overflow-x-auto rounded-lg bg-black/60 p-3.5 text-ui whitespace-pre-wrap text-fg-secondary">
              {this.state.error.stack}
            </pre>
          )}
          {this.state.errorInfo?.componentStack && (
            <pre className="overflow-x-auto rounded-lg bg-black/60 p-3.5 text-xs whitespace-pre-wrap text-fg-muted">
              {this.state.errorInfo.componentStack}
            </pre>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              onClick={() => window.location.reload()}
              className="bg-accent-purple px-5 py-2.5 font-semibold text-on-accent"
            >
              Reload UI
            </button>
            <button
              onClick={() => void this.handleCopyReport()}
              className="rounded-lg border border-line bg-white/5 px-4 py-2.5 text-sm font-semibold text-fg hover:bg-white/8"
            >
              Copy Error Report
            </button>
            <button
              onClick={() => void this.handleExportLogs()}
              className="rounded-lg border border-line bg-white/5 px-4 py-2.5 text-sm font-semibold text-fg hover:bg-white/8"
            >
              Export Log File
            </button>
          </div>
          {this.state.reportStatus && (
            <p className="mt-3 text-xs text-fg-muted">{this.state.reportStatus}</p>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

const isDownloadsWindow =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'downloads';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {isDownloadsWindow ? (
        <Suspense fallback={null}>
          <LazyDownloadsWindow />
        </Suspense>
      ) : (
        <App />
      )}
    </ErrorBoundary>
  </StrictMode>,
);
