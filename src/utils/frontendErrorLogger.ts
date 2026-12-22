import { logFrontendError } from '../types/diagnostics';

const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEDUP_WINDOW_MS = 5_000;

let windowStart = 0;
let windowCount = 0;
let lastKey = '';
let lastTime = 0;
let installed = false;

/** Resets in-memory rate-limit/dedup state (intended for tests). */
export function resetFrontendErrorLoggerState(): void {
  windowStart = 0;
  windowCount = 0;
  lastKey = '';
  lastTime = 0;
}

function extractMessageAndStack(error: unknown, extraStack?: string): { message: string; stack?: string } {
  let message: string;
  let stack: string | undefined;

  if (error instanceof Error) {
    message = `${error.name}: ${error.message}`;
    stack = error.stack;
  } else if (typeof error === 'string') {
    message = error;
  } else if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    message = (error as { message: string }).message;
  } else {
    message = String(error);
  }

  if (extraStack) {
    stack = stack ? `${stack}\n${extraStack}` : extraStack;
  }
  return { message: message.slice(0, 1024), stack: stack?.slice(0, 3072) };
}

/**
 * Safely forwards a frontend error to the backend rotating log file.
 * Rate-limited and deduplicated; never throws (safe in browser-only dev mode).
 */
export function reportFrontendError(
  source: string,
  error: unknown,
  extraStack?: string,
  level: 'error' | 'warn' = 'error',
): boolean {
  const now = Date.now();
  if (now - windowStart >= RATE_LIMIT_WINDOW_MS) {
    windowStart = now;
    windowCount = 0;
  }

  const { message, stack } = extractMessageAndStack(error, extraStack);
  const key = `${level}:${source}:${message}`;
  if (key === lastKey && now - lastTime < DEDUP_WINDOW_MS) {
    return false;
  }
  if (windowCount >= RATE_LIMIT_MAX) {
    return false;
  }

  windowCount += 1;
  lastKey = key;
  lastTime = now;

  try {
    void logFrontendError({ level, source, message, stack }).catch(() => {
      // Ignore IPC failures when running outside Tauri or during shutdown.
    });
  } catch {
    // Never allow error reporting to throw.
  }
  return true;
}

/** Installs idempotent global handlers for uncaught errors and unhandled promise rejections. */
export function installGlobalErrorHandlers(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    const err = event.error ?? event.message ?? 'Unknown window error';
    reportFrontendError('window.error', err);
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    reportFrontendError('window.unhandledrejection', event.reason ?? 'Unhandled promise rejection');
  });
}
