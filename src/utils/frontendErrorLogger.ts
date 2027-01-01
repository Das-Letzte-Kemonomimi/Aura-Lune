import { logFrontendError } from '../types/diagnostics';
import { isRecord } from './json';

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

function describe(error: unknown, extraStack?: string): { message: string; stack?: string } {
  const hasMessage = isRecord(error) && typeof error.message === 'string';
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(hasMessage ? error.message : error);
  const stacks = [error instanceof Error ? error.stack : undefined, extraStack].filter(Boolean);
  return { message: message.slice(0, 1024), stack: stacks.join('\n').slice(0, 3072) || undefined };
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

  const { message, stack } = describe(error, extraStack);
  const key = `${level}:${source}:${message}`;
  const isRepeat = key === lastKey && now - lastTime < DEDUP_WINDOW_MS;
  if (isRepeat || windowCount >= RATE_LIMIT_MAX) return false;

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
  if (installed) return;
  installed = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    const err = event.error ?? event.message ?? 'Unknown window error';
    reportFrontendError('window.error', err);
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    reportFrontendError('window.unhandledrejection', event.reason ?? 'Unhandled promise rejection');
  });
}
