/** Update command contracts (`commands/updates.rs`, `updater/mod.rs`). */

import type { PlatformCapabilities } from '../utils/platform';

export type InstallKind =
  | 'app_image_managed'
  | 'app_image_other'
  | 'windows_nsis'
  | 'windows_portable'
  | 'windows_portable_read_only'
  | 'system'
  | 'dev_server'
  | 'flatpak';

export type UpdateChannel = 'stable' | 'dev';

export interface BuildInfo {
  version: string;
  commit: string;
  commit_short: string;
  channel: UpdateChannel;
  install_kind: InstallKind;
  capabilities?: PlatformCapabilities;
}

export interface UpdateAsset {
  name: string;
  url: string;
  size: number;
  sha256: string | null;
  checksums_url: string | null;
}

export interface UpdateInfo {
  available: boolean;
  channel: UpdateChannel;
  current_version: string;
  current_commit: string;
  /** Version (stable) or `dev-<short commit>` (dev); the "skip" setting key. */
  latest_version: string | null;
  latest_commit: string | null;
  release_url: string | null;
  release_notes: string | null;
  asset: UpdateAsset | null;
  install_kind: InstallKind;
  can_install: boolean;
  /** Unix (s). */
  checked_at: number;
}

/** The release before the running one (`find_previous_version`). */
export interface PreviousRelease {
  version: string;
}

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
}
