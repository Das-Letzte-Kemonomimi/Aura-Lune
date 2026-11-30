import type { Recap, TopItem } from '../types/recap';

/** A recap with no listening at all, the shape the backend returns for an empty history. */
export function emptyRecap(): Recap {
  return {
    from: 0,
    to: 1,
    totals: {
      listened_ms: 0,
      plays: 0,
      distinct_tracks: 0,
      distinct_artists: 0,
      distinct_albums: 0,
      new_tracks: 0,
      new_artists: 0,
      active_days: 0,
      days_in_range: 30,
      avg_ms_per_active_day: 0,
      prev: null,
      listening_since: null,
    },
    tops: { tracks: [], artists: [], albums: [], genres: [] },
    rhythm: {
      by_hour: Array.from({ length: 24 }, () => 0),
      by_weekday: Array.from({ length: 7 }, () => 0),
      heatmap: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
      daily: [],
      peak_hour: null,
      peak_weekday: null,
    },
    habits: {
      sessions: 0,
      avg_session_ms: 0,
      longest_session: null,
      longest_streak_days: 0,
      current_streak_days: 0,
      skip_rate: 0,
      completion_rate: 0,
      most_skipped_track: null,
      on_repeat: null,
      shuffle_share: 0,
      first_play: null,
      last_play: null,
    },
    sound: { bpm_histogram: [], avg_bpm: null, keys: [], decades: [], avg_track_ms: 0 },
    audiophile: {
      by_format: [],
      hires_share: 0,
      sample_rates: [],
      dsp: { tempo_ms: 0, pitch_ms: 0, eq_ms: 0, stems_ms: 0 },
    },
    library: { total_tracks: 0, never_played: 0, favorites: 0, rated: 0, growth: [], forgotten_gems: [] },
    milestones: [],
    available_years: [],
  };
}

export function topItem(name: string, overrides: Partial<TopItem> = {}): TopItem {
  return {
    id: null,
    name,
    subtitle: null,
    plays: 1,
    listened_ms: 60_000,
    share: 0,
    prev_rank: null,
    album_id: null,
    cover_path: null,
    ...overrides,
  };
}

/** A recap with enough listening for personas to apply; callers adjust the parts under test. */
export function listenedRecap(mutate: (recap: Recap) => void = () => {}): Recap {
  const recap = emptyRecap();
  recap.totals.listened_ms = 10 * 3_600_000;
  recap.totals.plays = 100;
  recap.totals.distinct_tracks = 40;
  mutate(recap);
  return recap;
}
