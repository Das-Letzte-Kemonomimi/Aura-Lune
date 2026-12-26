/**
 * Which `localStorage` preferences belong to a backup. Every `auralune_*` key the app uses is in
 * exactly one of these lists; `portablePreferences.test.ts` fails when a new key is in none.
 */

/** Choices about the app itself. */
export const SETTINGS_PREFERENCES: readonly string[] = [
  'auralune_album_grid_size',
  'auralune_album_playback_mode',
  'auralune_album_view_mode',
  'auralune_ambience_detail',
  'auralune_ambience_mode',
  'auralune_ambience_opacity',
  'auralune_ambience_reactive',
  'auralune_background_visuals',
  'auralune_bigscreen_ambience',
  'auralune_bigscreen_ambient_spectrum',
  'auralune_bigscreen_backdrop',
  'auralune_bigscreen_pin_hud',
  'auralune_bigscreen_side_panel',
  'auralune_button_glow_enabled',
  'auralune_counter_remaining',
  'auralune_custom_radio_stations',
  'auralune_desktop_lyrics_collapsed',
  'auralune_desktop_lyrics_font_size',
  'auralune_desktop_lyrics_locked',
  'auralune_desktop_lyrics_opacity',
  'auralune_font_size',
  'auralune_hidden_nav_tabs',
  'auralune_hide_duplicates',
  'auralune_instant_volume',
  'auralune_library_album_page_size',
  'auralune_library_artist_page_size',
  'auralune_library_group_by',
  'auralune_library_page_size',
  'auralune_library_sort_field',
  'auralune_library_sort_order',
  'auralune_library_table',
  'auralune_lyrics_autoscroll',
  'auralune_lyrics_dictionary_offer',
  'auralune_lyrics_romaji_mode',
  'auralune_nowplaying_visual_mode',
  'auralune_page_width',
  'auralune_piano_roll_all_key_labels',
  'auralune_piano_roll_labels',
  'auralune_piano_roll_px_per_sec',
  'auralune_piano_roll_row_height',
  'auralune_player_bar_layout',
  'auralune_playlist_table',
  'auralune_playlists_show_all',
  'auralune_playlists_sort_field',
  'auralune_practice_settings',
  'auralune_queue_columns_v1',
  'auralune_queue_expanded_v1',
  'auralune_queue_table',
  'auralune_search_suggestions',
  'auralune_shortcuts',
  'auralune_silence_trimming_enabled',
  'auralune_silence_trimming_threshold',
  'auralune_stats_era_step',
  'auralune_stats_range',
  'auralune_surface_opacity',
  'auralune_tape_speed',
  'auralune_tape_type',
  'auralune_transcode_auto_enqueue',
  'auralune_ui_font',
  'auralune_ui_scale',
  'auralune_vinyl_rpm',
  'auralune_visualizer_large',
  'auralune_visualizer_mode',
  'auralune_volume_curve',
  'auralune_volume_osd_position',
  'auralune_volume_unit',
  'auralune_vumeter_theme',
  'auralune_waveform_style',
  'auralune_waveform_zoom',
];

/** Everything that changes what is heard. */
export const SOUND_PREFERENCES: readonly string[] = [
  'auralune_autoeq_match_engine',
  'auralune_crossfeed_enabled',
  'auralune_crossfeed_fcut',
  'auralune_crossfeed_feed',
  'auralune_crossfeed_preset',
  'auralune_replaygain_fallback',
  'auralune_replaygain_mode',
  'auralune_replaygain_preamp',
  'auralune_replaygain_prevent_clipping',
  'auralune_soundscape_autosync',
  'auralune_soundscape_settings',
  'auralune_vinyl_sim_config_v1',
];

/** Left out: caches, places on this screen or disk, open tabs, and keys that older versions used. */
export const LOCAL_PREFERENCES: readonly string[] = [
  'auralune_desktop_lyrics_pos',
  'auralune_desktop_notifications',
  'auralune_notifications_enabled',
  'auralune_onboarding_completed',
  'auralune_player_tab',
  'auralune_queue_playlist_origins',
  'auralune_recap_opt_in',
  'auralune_recent_searches',
  'auralune_settings_tab',
  'auralune_stats_tab',
  'auralune_track_key_bpm_',
  'auralune_transcode_last_dir',
];

export interface InterfacePreferences {
  settings: Record<string, string>;
  sound: Record<string, string>;
}

function readAll(keys: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (value !== null) values[key] = value;
  }
  return values;
}

function removeKeys(keys: readonly string[]): void {
  for (const key of keys) localStorage.removeItem(key);
}

function writeKnown(values: Record<string, string>, known: readonly string[]): void {
  for (const key of known) {
    if (typeof values[key] === 'string') localStorage.setItem(key, values[key]);
  }
}

/**
 * Forgets the preferences a reset or restore emptied, then takes over the new ones. Only listed
 * keys are written, whatever a backup holds. Runs before the first render: hooks read their
 * preference once.
 */
export function applyPreferences(
  clear: readonly ('settings' | 'sound' | 'everything')[],
  next: InterfacePreferences,
): void {
  if (clear.includes('everything')) {
    removeKeys(Object.keys(localStorage).filter((key) => key.startsWith('auralune_')));
  }
  if (clear.includes('settings')) removeKeys(SETTINGS_PREFERENCES);
  if (clear.includes('sound')) removeKeys(SOUND_PREFERENCES);
  writeKnown(next.settings, SETTINGS_PREFERENCES);
  writeKnown(next.sound, SOUND_PREFERENCES);
}

/** The preferences to put into a backup. One that was never changed is not there. */
export function readPortablePreferences(): InterfacePreferences {
  try {
    return { settings: readAll(SETTINGS_PREFERENCES), sound: readAll(SOUND_PREFERENCES) };
  } catch {
    // localStorage unavailable: nothing was saved either.
    return { settings: {}, sound: {} };
  }
}
