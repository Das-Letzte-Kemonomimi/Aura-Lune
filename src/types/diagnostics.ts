import type { DspEngineType } from './playback';
import { invoke } from '../api/ipc';
import type { PlatformCapabilities } from '../utils/platform';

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

/** GStreamer elements behind one feature; mirrors `commands::health::PluginHealthDto`. */
export interface PluginHealth {
  id: string;
  found: string[];
  /** Plugin sets that are missing (`good`, `libav`, …). Empty means that the feature works. */
  missing_sets: string[];
}

/** Mirrors `commands::health::AudioSystemHealthDto`. */
export interface AudioSystemHealth {
  output: {
    element: string | null;
    backend_name: string;
    backend_version: string | null;
    /** `null` when the devices could not be listed. */
    device_count: number | null;
  };
  engines: { engine: Exclude<DspEngineType, 'Bypass'>; error: string | null }[];
  formats: PluginHealth[];
  effects: PluginHealth[];
  streaming: PluginHealth;
  database: {
    /** What SQLite found wrong with the file; empty means intact. */
    problems: string[];
    tracks_count: number | null;
    albums_count: number | null;
  };
  gstreamer_version: string;
  /** Known only while a track is loaded. */
  sample_rate: number | null;
  channels: number | null;
  audio_buffer_ms: number;
  dsp_block_size: number;
  media_controls_active: boolean;
  media_controls_backend: string;
  waybar_ipc_active: boolean;
  waybar_ipc_path: string;
  fifo_ipc_active: boolean;
  fifo_ipc_path: string;
  /** The app brings its own GStreamer, so the user cannot add a missing plugin. */
  bundled_plugins: boolean;
  capabilities: PlatformCapabilities;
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
