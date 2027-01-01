/**
 * Typed access to the app settings stored in SQLite (`app_settings`).
 *
 * The keys are a closed union: a typo in a setting name is a compile error, not a
 * silent read or write of another key. The backend refuses every key it does not list, so a new
 * setting goes in three places: `SETTING_KEYS` here, `UI_SETTING_KEYS` in
 * `src-tauri/src/commands/ui_settings.rs` and a class in `crates/storage/src/backup/setting_class.rs`.
 * Values are text (the backend stores `TEXT`); parsing stays with the caller.
 */
import { invoke, logFailure } from './ipc';

export const SETTING_KEYS = [
  'album_playback_mode',
  'app_language',
  'auto_fetch_covers_bg',
  'autoplay_enabled',
  'bass_boost',
  'close_to_tray',
  'crossfade_duration',
  'desktop_notifications_enabled',
  'dsp_default_engine',
  'dsp_restore_on_startup',
  'dsp_saved_settings',
  'dynamics_state',
  'eq_enabled_on_startup',
  'lastfm_custom_key',
  'lastfm_custom_secret',
  'lastfm_enabled',
  'lastfm_session_key',
  'lastfm_username',
  'limiter_enabled',
  'listening_history_enabled',
  'listenbrainz_enabled',
  'listenbrainz_token',
  'library_check_on_startup',
  'library_watch_folders',
  'parametric_eq_state',
  'playback_volume',
  'preamp_auto',
  'preamp_db',
  'restore_session_on_startup',
  'seek_fade_enabled',
  'stereo_widener_active',
  'stereo_widener_amount',
  'tools_auto_update',
  'update_check_enabled',
  'update_skipped_version',
  'ytdlp_auto_play_first',
  'ytdlp_auto_queue',
  'ytdlp_default_bitrate',
  'ytdlp_default_dir',
  'ytdlp_default_folder_structure',
  'ytdlp_default_format',
  'ytdlp_max_concurrency',
] as const;

/** Settings the UI may read but not write: a command of their own saves them and applies the change. */
export const READ_ONLY_SETTING_KEYS = ['youtube_stream_quality'] as const;

/** A setting the UI may read and write. */
export type SettingKey = (typeof SETTING_KEYS)[number];

export type ReadableSettingKey = SettingKey | (typeof READ_ONLY_SETTING_KEYS)[number];

type StoredSettings = Record<string, string>;

/** How long reads are answered from the snapshot taken when the app starts. */
export const STARTUP_SNAPSHOT_MS = 5000;

/** All settings, read once when the window starts; `null` when that read failed. */
let startupSnapshot: Promise<StoredSettings | null> | null = null;
let snapshotExpired = false;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
/** Values written while the snapshot is in use; it may have been read before them. */
const writtenSinceStart = new Map<ReadableSettingKey, string>();

function expireSnapshot(): void {
  clearTimeout(expiryTimer);
  snapshotExpired = true;
  startupSnapshot = null;
  writtenSinceStart.clear();
}

/** Starts over as a freshly opened window (for tests). */
export function resetSettingsSnapshot(): void {
  expireSnapshot();
  snapshotExpired = false;
}

async function loadSnapshot(): Promise<StoredSettings | null> {
  try {
    const all = await invoke<StoredSettings | undefined>('get_all_app_settings');
    return all && typeof all === 'object' ? all : null;
  } catch {
    return null;
  }
}

/**
 * Reads a setting; `null` when it has not been saved yet. While the app starts, all reads share
 * one request for the whole table; afterwards each asks the backend, which may have changed it.
 */
export async function getSetting(key: ReadableSettingKey): Promise<string | null> {
  if (!snapshotExpired) {
    if (!startupSnapshot) {
      startupSnapshot = loadSnapshot();
      expiryTimer = setTimeout(expireSnapshot, STARTUP_SNAPSHOT_MS);
    }
    const all = await startupSnapshot;
    const written = writtenSinceStart.get(key);
    if (written !== undefined) return written;
    if (all) return Object.hasOwn(all, key) ? all[key] : null;
  }
  return invoke<string | null>('get_app_setting', { key });
}

/** Writes a setting (overwrites the previous value). */
export async function setSetting(key: SettingKey, value: string): Promise<void> {
  if (!snapshotExpired) writtenSinceStart.set(key, value);
  try {
    await invoke<void>('set_app_setting', { key, value });
  } catch (e: unknown) {
    // The stored value is no longer known here, so ask the backend from now on.
    expireSnapshot();
    throw e;
  }
}

/** Reads a setting at start-up and hands it over; when that fails, the default stays in use. */
export async function restoreSetting(key: ReadableSettingKey, apply: (value: string | null) => unknown): Promise<void> {
  await getSetting(key).then(apply).catch(logFailure(`Failed to read ${key}`));
}

/** Saves a setting; a failure is only logged. */
export async function saveSetting(key: SettingKey, value: string): Promise<void> {
  await setSetting(key, value).catch(logFailure(`Failed to save ${key}`));
}
