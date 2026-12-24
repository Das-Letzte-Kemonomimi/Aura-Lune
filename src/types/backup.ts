import type { Theme } from './theme';

/** Parts of a backup, in the order the app lists them. */
export const BACKUP_PARTS = ['settings', 'sound', 'themes', 'playlists', 'favourites', 'plays'] as const;
export type BackupPart = (typeof BACKUP_PARTS)[number];

/** `add` keeps what is here; `replace` clears each restored part first. */
export type RestoreMode = 'add' | 'replace';

export interface BackupPartInfo {
  part: BackupPart;
  count: number;
}

export interface CreatedBackup {
  path: string;
  size_bytes: number;
  parts: BackupPartInfo[];
}

export interface BackupPreview {
  /** Empty for a single theme that an older version exported. */
  app_version: string;
  /** Unix seconds; 0 when the file does not say. */
  created_at: number;
  parts: BackupPartInfo[];
  songs_total: number;
  /** Songs of the backup that are in this library now. */
  songs_matched: number;
}

export interface RestoreSummary {
  songs_matched: number;
  /** Songs that get their data once a scan finds them. */
  songs_waiting: number;
  /** Things in the file that this version could not use. */
  skipped: number;
}

export interface ImportedTheme {
  theme: Theme;
  /** The file names a wallpaper but has no usable copy of it. */
  wallpaper_missing: boolean;
}
