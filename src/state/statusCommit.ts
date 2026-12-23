import type { PlaybackStatus } from '../types/playback';

type FieldComparers = { [K in keyof Required<PlaybackStatus>]: (a: PlaybackStatus[K], b: PlaybackStatus[K]) => boolean };

const same = (a: unknown, b: unknown): boolean => Object.is(a, b);

/** For fields that are read from `livePlayback`: a change never forces a commit. */
const live = (): boolean => true;

function sameItems(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  if (a === b) return true;
  return a !== undefined && b !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}

/** Compares objects whose values are all primitives. */
function sameFields<T extends object>(a: T | null | undefined, b: T | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

/** One comparer per field: a new field of `PlaybackStatus` does not compile until it is listed here. */
const COMPARERS: FieldComparers = {
  position_ms: live,
  spectrum: live,
  volume: live,
  state: same,
  duration_ms: same,
  pitch_semitones: same,
  tempo_ratio: same,
  rate_ratio: same,
  engine: same,
  capabilities: sameFields,
  loop_mode: same,
  shuffle: same,
  stop_after_current: same,
  current_index: same,
  shuffle_cursor: same,
  queue_items_revision: same,
  current_track: sameFields,
  equalizer_enabled: same,
  equalizer_bands: sameItems,
  parametric_eq_enabled: same,
  compressor_enabled: same,
  saturator_enabled: same,
  limiter_enabled: same,
  clip_detected: same,
  replaygain_config: sameFields,
  replaygain_status: sameItems,
  live_stream_title: same,
  live_stream_cover_url: same,
  provider_cover_url: same,
  is_stems_active: same,
  active_stem_project_id: same,
  is_loading: same,
  processing_stages: sameItems,
  audio_path: sameFields,
};

const FIELDS = Object.keys(COMPARERS) as (keyof PlaybackStatus)[];

function sameField<K extends keyof PlaybackStatus>(key: K, a: PlaybackStatus, b: PlaybackStatus): boolean {
  return COMPARERS[key](a[key], b[key]);
}

/**
 * Whether a new status frame should update the React state.
 *
 * `true` only when something other than the "live" fields (`position_ms`, `spectrum`, `volume`)
 * changed (state, track, DSP, EQ…). While playing uninterrupted, `App` stays idle.
 */
export function shouldCommitStatus(prev: PlaybackStatus, next: PlaybackStatus): boolean {
  return FIELDS.some((key) => !sameField(key, prev, next));
}
