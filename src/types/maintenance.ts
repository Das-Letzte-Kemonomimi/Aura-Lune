import type { BackupPart, RestoreMode, RestoreSummary } from './backup';

/** What `reset_data` empties. */
export type ResetTarget = BackupPart | 'everything';

/** Everything the Reset list offers. */
export type ResetAction = ResetTarget | 'rebuild';

/** Why a safety copy was made. */
export type SafetyCopyReason =
  | `reset_${ResetTarget}`
  | 'rebuild_library'
  | 'restore_backup'
  | 'restore_copy'
  | 'library_refresh'
  | 'watched_folders'
  | 'library_regroup'
  | 'unknown';

export interface SafetyCopy {
  file_name: string;
  reason: SafetyCopyReason;
  /** Unix seconds. */
  created_at: number;
  size_bytes: number;
}

export type MaintenanceJob =
  | { job: 'reset'; target: ResetTarget }
  | { job: 'restore_backup'; file_name: string; parts: BackupPart[]; mode: RestoreMode }
  | { job: 'restore_copy'; file_name: string };

/** What a job that needed a restart did, read once from `take_maintenance_result`. */
export interface MaintenanceResult {
  job: MaintenanceJob;
  /** Why it failed; nothing has changed then. */
  error: string | null;
  summary: RestoreSummary | null;
  /** The preferences to forget before `interface` is taken over. */
  clear: ('settings' | 'sound' | 'everything')[];
  interface: { settings: Record<string, string>; sound: Record<string, string> };
}
