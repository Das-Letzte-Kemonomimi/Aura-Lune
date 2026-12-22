import { invoke } from '../api/ipc';

export interface LogStatus {
  log_dir: string;
  total_bytes: number;
  max_total_bytes: number;
  session_file_count: number;
  crash_file_count: number;
  has_recent_crash: boolean;
  verbose_enabled: boolean;
  dropped_count: number;
}

export interface FrontendErrorPayload {
  level: 'error' | 'warn';
  source: string;
  message: string;
  stack?: string;
}

export function getLogStatus(): Promise<LogStatus> {
  return invoke<LogStatus>('get_log_status');
}

export function setVerboseLogging(enabled: boolean): Promise<boolean> {
  return invoke<boolean>('set_verbose_logging', { enabled });
}

export function getDiagnosticReport(compact = true): Promise<string> {
  return invoke<string>('get_diagnostic_report', { compact });
}

export function exportDiagnosticLogs(path?: string): Promise<string | null> {
  return invoke<string | null>('export_diagnostic_logs', path ? { path } : {});
}

export function openLogsFolder(): Promise<string> {
  return invoke<string>('open_logs_folder');
}

export function clearDiagnosticLogs(): Promise<LogStatus> {
  return invoke<LogStatus>('clear_diagnostic_logs');
}

export function logFrontendError(payload: FrontendErrorPayload): Promise<void> {
  return invoke<void>('log_frontend_error', {
    level: payload.level,
    source: payload.source,
    message: payload.message,
    stack: payload.stack ?? null,
  });
}
