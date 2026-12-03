/** Contracts of the Recap and Stats commands (`get_recap`, `get_track_listening_stats`), mirroring the Rust DTOs. */
import type { TrackRecord } from './library';

/** A range the user can pick; calendar ranges are in local time. */
export type RecapRange =
  | { kind: 'last_7_days' }
  | { kind: 'last_30_days' }
  | { kind: 'last_90_days' }
  | { kind: 'month'; year: number; month: number }
  | { kind: 'year'; year: number }
  | { kind: 'all_time' };

export interface PeriodTotals {
  listened_ms: number;
  /** Counted plays (the track reached the play threshold). */
  plays: number;
  distinct_tracks: number;
  distinct_artists: number;
  distinct_albums: number;
  /** First-ever counted play falls in the period. */
  new_tracks: number;
  new_artists: number;
  active_days: number;
}

export interface RecapTotals extends PeriodTotals {
  days_in_range: number;
  avg_ms_per_active_day: number;
  /** `null` for all time and when the previous period has no history. */
  prev: PeriodTotals | null;
  /** Unix seconds of the very first recorded play. */
  listening_since: number | null;
}

export interface TopItem {
  /** Track or album id; `null` for artists and genres. */
  id: number | null;
  name: string;
  /** The artist of a track or an album. */
  subtitle: string | null;
  plays: number;
  listened_ms: number;
  /** Share of the range's listening time, `0..1`. */
  share: number;
  /** 1-based rank in the previous period; `null` = new in the list. */
  prev_rank: number | null;
  album_id: number | null;
  /** A ready-to-use cover URL (not a file path). */
  cover_path: string | null;
}

export interface RecapTops {
  tracks: TopItem[];
  artists: TopItem[];
  albums: TopItem[];
  genres: TopItem[];
  /** Listening time of the genres ranked below the top list. */
  genres_other_ms: number;
}

export interface DailyListening {
  /** Local date, `YYYY-MM-DD`. */
  date: string;
  ms: number;
}

export interface RecapRhythm {
  /** 24 entries, local hour of day. */
  by_hour: number[];
  /** 7 entries, Monday first. */
  by_weekday: number[];
  /** `heatmap[weekday][hour]`, Monday first. */
  heatmap: number[][];
  daily: DailyListening[];
  peak_hour: number | null;
  /** Monday = 0. */
  peak_weekday: number | null;
}

export interface RecapHabits {
  sessions: number;
  avg_session_ms: number;
  longest_session: { ms: number; started_at: number } | null;
  longest_streak_days: number;
  current_streak_days: number;
  /** `0..1`, out of plays that ended deliberately. */
  skip_rate: number;
  completion_rate: number;
  most_skipped_track: { track_id: number; title: string; artist: string; skips: number } | null;
  on_repeat: { track_id: number; title: string; artist: string; plays: number; date: string } | null;
  shuffle_share: number;
  first_play: number | null;
  last_play: number | null;
}

export interface RecapSound {
  /** 10-BPM buckets; `start` is the lower bound. */
  bpm_histogram: { start: number; plays: number }[];
  avg_bpm: number | null;
  /** Camelot notation, for example `8B`. */
  keys: { key: string; plays: number }[];
  decades: { decade: number; plays: number }[];
  release_years: { year: number; plays: number }[];
  avg_track_ms: number;
}

export interface LabelMs {
  label: string;
  ms: number;
}

export interface RecapAudiophile {
  by_format: LabelMs[];
  /** Share of time at 24-bit or above 48 kHz, `0..1`. */
  hires_share: number;
  sample_rates: LabelMs[];
  dsp: { tempo_ms: number; pitch_ms: number; eq_ms: number; stems_ms: number };
}

export interface MonthCount {
  /** `YYYY-MM`. */
  month: string;
  count: number;
}

export interface RecapLibrary {
  total_tracks: number;
  never_played: number;
  favorites: number;
  rated: number;
  growth: MonthCount[];
  forgotten_gems: TrackRecord[];
}

export interface Milestone {
  /** 100, 500, 1000, 5000 or 10000. */
  milestone: number;
  track_id: number;
  title: string;
  artist: string;
  reached_at: number;
}

export interface Recap {
  from: number;
  to: number;
  totals: RecapTotals;
  tops: RecapTops;
  rhythm: RecapRhythm;
  habits: RecapHabits;
  sound: RecapSound;
  audiophile: RecapAudiophile;
  library: RecapLibrary;
  milestones: Milestone[];
  /** Years that have data, newest first. */
  available_years: number[];
}

export interface TrackListeningStats {
  first_played_at: number | null;
  last_played_at: number | null;
  counted_plays: number;
  skips: number;
  /** Skipped share of the plays that ended deliberately, `0..1`. */
  skip_rate: number;
  completion_rate: number;
  listened_ms: number;
  /** Counted plays for each of the last 12 months, oldest first. */
  plays_per_month: MonthCount[];
  best_day: DailyListening | null;
}
