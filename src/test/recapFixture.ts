import type { Recap, TopItem } from '../types/recap';

/** A recap with no listening at all, the shape the backend returns for an empty history. */
export function emptyRecap(): Recap {
  return {
    from: 0,
    to: 1,
    prev_from: 0,
    prev_to: 0,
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
      has_baseline: false,
      prev: null,
      listening_since: null,
    },
    tops: { tracks: [], artists: [], albums: [], genres: [], genres_other_ms: 0 },
    rhythm: {
      by_hour: Array.from({ length: 24 }, () => 0),
      by_weekday: Array.from({ length: 7 }, () => 0),
      heatmap: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
      daily: [],
      peak_window: null,
      peak_weekday: null,
    },
    habits: {
      sessions: 0,
      typical_session_ms: 0,
      longest_session: null,
      longest_streak_days: 0,
      current_streak_days: 0,
      skip_rate: 0,
      completion_rate: 0,
      most_skipped_track: null,
      on_repeat: null,
      shuffle_share: 0,
      album_share: 0,
      first_play: null,
      last_play: null,
    },
    sound: {
      bpm_histogram: [],
      median_bpm: null,
      bpm_coverage: 0,
      keys: [],
      key_coverage: 0,
      decades: [],
      release_years: [],
      avg_track_ms: 0,
    },
    audiophile: {
      by_format: [],
      hires_share: 0,
      sample_rates: [],
      dsp: { tempo_ms: 0, pitch_ms: 0, eq_ms: 0, stems_ms: 0, tracked_ms: 0 },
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
  recap.totals.has_baseline = true;
  recap.audiophile.dsp.tracked_ms = recap.totals.listened_ms;
  mutate(recap);
  return recap;
}

/** A busy recap touching every section; the numbers are small but self-consistent. */
export function richRecap(): Recap {
  const recap = listenedRecap();
  recap.totals = {
    ...recap.totals,
    listened_ms: 10 * 3_600_000,
    plays: 100,
    distinct_artists: 12,
    new_tracks: 7,
    active_days: 20,
    days_in_range: 30,
    avg_ms_per_active_day: 1_800_000,
    prev: {
      listened_ms: 5 * 3_600_000,
      plays: 100,
      distinct_tracks: 30,
      distinct_artists: 12,
      distinct_albums: 8,
      new_tracks: 3,
      new_artists: 1,
      active_days: 10,
    },
  };
  recap.from = Date.UTC(2024, 2, 1) / 1000;
  recap.to = Date.UTC(2024, 3, 1) / 1000;
  recap.prev_from = Date.UTC(2024, 1, 1) / 1000;
  recap.prev_to = recap.from;
  recap.totals.listening_since = Date.UTC(2023, 4, 1) / 1000;
  recap.available_years = [2024, 2023];
  recap.tops.tracks = [
    topItem('Neon Rain', { id: 1, subtitle: 'Kitsune', plays: 20, listened_ms: 3_600_000, prev_rank: 3 }),
    topItem('Quiet Hours', { id: 2, subtitle: 'Moon', plays: 9, listened_ms: 1_800_000, prev_rank: null }),
  ];
  recap.tops.artists = [topItem('Kitsune', { plays: 40, listened_ms: 7_200_000, share: 0.3, prev_rank: 1 })];
  recap.tops.albums = [topItem('Afterglow', { id: 5, subtitle: 'Kitsune', plays: 25, album_id: 5 })];
  recap.rhythm.by_hour[23] = 3_600_000;
  recap.rhythm.by_hour[9] = 600_000;
  recap.rhythm.heatmap[2][23] = 3_600_000;
  recap.rhythm.daily = [
    { date: '2024-03-05', ms: 3_600_000 },
    { date: '2024-03-06', ms: 600_000 },
  ];
  recap.rhythm.peak_window = { start: 22, end: 1 };
  recap.rhythm.peak_weekday = 2;
  recap.habits = {
    ...recap.habits,
    sessions: 14,
    typical_session_ms: 2_400_000,
    longest_session: { ms: 4 * 3_600_000, started_at: 1_709_300_000 },
    longest_streak_days: 6,
    current_streak_days: 2,
    skip_rate: 0.2,
    completion_rate: 0.6,
    most_skipped_track: { track_id: 2, title: 'Quiet Hours', artist: 'Moon', skips: 4 },
    on_repeat: { track_id: 1, title: 'Neon Rain', artist: 'Kitsune', plays: 8, date: '2024-03-05' },
    shuffle_share: 0.4,
    album_share: 0.3,
  };
  recap.sound = {
    bpm_histogram: [
      { start: 90, plays: 10 },
      { start: 120, plays: 30 },
    ],
    median_bpm: 117.4,
    bpm_coverage: 0.4,
    keys: [{ key: '8B', plays: 12 }],
    key_coverage: 0.12,
    decades: [{ decade: 1990, plays: 5 }],
    release_years: [
      { year: 1995, plays: 2 },
      { year: 1998, plays: 3 },
    ],
    avg_track_ms: 210_000,
  };
  recap.audiophile = {
    by_format: [
      { label: 'FLAC', ms: 7_200_000 },
      { label: 'MP3', ms: 3_600_000 },
    ],
    hires_share: 0.55,
    sample_rates: [{ label: '44100', ms: 7_200_000 }],
    dsp: { tempo_ms: 600_000, pitch_ms: 0, eq_ms: 1_200_000, stems_ms: 0, tracked_ms: 10 * 3_600_000 },
  };
  recap.library = {
    total_tracks: 200,
    never_played: 50,
    favorites: 12,
    rated: 30,
    growth: [
      { month: '2024-01', count: 5 },
      { month: '2024-02', count: 9 },
    ],
    forgotten_gems: [
      { id: 9, title: 'Old Gem', artist: 'Dusty', path: '/m/9.flac', duration_ms: 1, format: 'FLAC', play_count: 7, last_played_at: 1_709_294_400 } as Recap['library']['forgotten_gems'][number],
    ],
  };
  return recap;
}
