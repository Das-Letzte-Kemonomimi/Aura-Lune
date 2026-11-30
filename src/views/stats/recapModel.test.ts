import { describe, it, expect } from 'vitest';
import { derivePersonas, deltaPercent, pickHeadline, rankMovement } from './recapModel';
import { emptyRecap, listenedRecap, topItem } from '../../test/recapFixture';

const HOUR = 3_600_000;

describe('deltaPercent', () => {
  it('rounds the change against the previous period', () => {
    expect(deltaPercent(150, 100)).toBe(50);
    expect(deltaPercent(50, 100)).toBe(-50);
    expect(deltaPercent(100, 100)).toBe(0);
    expect(deltaPercent(2, 3)).toBe(-33);
  });

  it('has no answer without a usable baseline', () => {
    expect(deltaPercent(10, null)).toBeNull();
    expect(deltaPercent(10, undefined)).toBeNull();
    expect(deltaPercent(10, 0)).toBeNull();
  });
});

describe('rankMovement', () => {
  it('reports up, down, same and new entries', () => {
    expect(rankMovement(1, 3, true)).toEqual({ kind: 'up', by: 2 });
    expect(rankMovement(4, 2, true)).toEqual({ kind: 'down', by: 2 });
    expect(rankMovement(2, 2, true)).toEqual({ kind: 'same' });
    expect(rankMovement(2, null, true)).toEqual({ kind: 'new' });
  });

  it('shows nothing when there is no previous period to compare with', () => {
    expect(rankMovement(1, null, false)).toEqual({ kind: 'none' });
    expect(rankMovement(1, 5, false)).toEqual({ kind: 'none' });
  });
});

describe('derivePersonas', () => {
  const night = (recap: ReturnType<typeof emptyRecap>, share: number) => {
    recap.rhythm.by_hour[23] = share * 100;
    recap.rhythm.by_hour[14] = (1 - share) * 100;
  };

  it('returns nothing for too little listening', () => {
    const recap = emptyRecap();
    recap.totals.listened_ms = 5 * 60_000;
    recap.audiophile.hires_share = 0.9;
    expect(derivePersonas(recap)).toEqual([]);
  });

  it('detects a night owl by the share of late-night time', () => {
    const recap = listenedRecap((r) => night(r, 0.4));
    const [persona] = derivePersonas(recap);
    expect(persona.key).toBe('night_owl');
    expect(persona.value).toBeCloseTo(0.4);
    expect(derivePersonas(listenedRecap((r) => night(r, 0.3)))).toEqual([]);
  });

  it('detects an early bird by morning hours', () => {
    const recap = listenedRecap((r) => {
      r.rhythm.by_hour[6] = 60;
      r.rhythm.by_hour[20] = 40;
    });
    expect(derivePersonas(recap).map((p) => p.key)).toEqual(['early_bird']);
  });

  it('needs a sample of distinct tracks before calling someone an explorer', () => {
    const few = listenedRecap((r) => {
      r.totals.distinct_tracks = 4;
      r.totals.new_tracks = 4;
    });
    expect(derivePersonas(few)).toEqual([]);
    const many = listenedRecap((r) => {
      r.totals.distinct_tracks = 20;
      r.totals.new_tracks = 12;
    });
    expect(derivePersonas(many).map((p) => p.key)).toEqual(['explorer']);
  });

  it('detects loyalty, repeats, hi-res, tempo play and marathons with their thresholds', () => {
    const loyal = listenedRecap((r) => {
      r.tops.artists = [topItem('A', { share: 0.25 })];
    });
    expect(derivePersonas(loyal)[0].key).toBe('loyalist');

    const repeat = listenedRecap((r) => {
      r.habits.on_repeat = { track_id: 1, title: 'T', artist: 'A', plays: 5, date: '2024-03-01' };
    });
    expect(derivePersonas(repeat)[0]).toMatchObject({ key: 'on_repeat', value: 5, unit: 'count' });

    const hires = listenedRecap((r) => {
      r.audiophile.hires_share = 0.5;
    });
    expect(derivePersonas(hires)[0].key).toBe('audiophile');

    const tempo = listenedRecap((r) => {
      r.audiophile.dsp.pitch_ms = r.totals.listened_ms * 0.1;
    });
    expect(derivePersonas(tempo)[0].key).toBe('tempo_tinkerer');

    const marathon = listenedRecap((r) => {
      r.habits.longest_session = { ms: 3 * HOUR, started_at: 0 };
    });
    expect(derivePersonas(marathon)[0]).toMatchObject({ key: 'marathoner', unit: 'ms' });
    const short = listenedRecap((r) => {
      r.habits.longest_session = { ms: 3 * HOUR - 1, started_at: 0 };
    });
    expect(derivePersonas(short)).toEqual([]);
  });

  it('separates album purists from shuffle fans', () => {
    const purist = listenedRecap((r) => {
      r.habits.shuffle_share = 0.05;
      r.habits.completion_rate = 0.8;
    });
    expect(derivePersonas(purist)[0].key).toBe('album_purist');
    const shuffled = listenedRecap((r) => {
      r.habits.shuffle_share = 0.7;
      r.habits.completion_rate = 0.8;
    });
    expect(derivePersonas(shuffled)[0].key).toBe('shuffle_spirit');
  });

  it('keeps only the two strongest personas, strongest first', () => {
    const recap = listenedRecap((r) => {
      r.audiophile.hires_share = 0.55; // score 1.1
      r.tops.artists = [topItem('A', { share: 0.5 })]; // score 2
      r.habits.on_repeat = { track_id: 1, title: 'T', artist: 'A', plays: 6, date: 'd' }; // 1.2
      r.habits.shuffle_share = 0.0;
      r.habits.completion_rate = 0.7; // 1.0
    });
    expect(derivePersonas(recap).map((p) => p.key)).toEqual(['loyalist', 'on_repeat']);
  });

  it('breaks equal scores by rule priority', () => {
    const recap = listenedRecap((r) => {
      r.audiophile.hires_share = 0.5;
      r.tops.artists = [topItem('A', { share: 0.25 })];
    });
    expect(derivePersonas(recap).map((p) => p.key)).toEqual(['audiophile', 'loyalist']);
  });
});

describe('pickHeadline', () => {
  it('has nothing to say about an empty recap', () => {
    const recap = emptyRecap();
    for (const topic of ['time', 'tracks', 'artists', 'rhythm', 'habits', 'sound', 'library'] as const) {
      expect(pickHeadline(recap, topic)).toBeNull();
    }
  });

  it('prefers a notable change in listening time, otherwise the total', () => {
    const changed = listenedRecap((r) => {
      r.totals.prev = { ...r.totals, listened_ms: 5 * HOUR };
    });
    expect(pickHeadline(changed, 'time')).toMatchObject({ key: 'time_change', value: 100 });
    const flat = listenedRecap((r) => {
      r.totals.prev = { ...r.totals, listened_ms: 9.5 * HOUR };
    });
    expect(pickHeadline(flat, 'time')).toMatchObject({ key: 'time_total', value: 10 * HOUR });
  });

  it('highlights a repeat obsession before the top track', () => {
    const recap = listenedRecap((r) => {
      r.tops.tracks = [topItem('Song', { plays: 9 })];
    });
    expect(pickHeadline(recap, 'tracks')).toMatchObject({ key: 'top_track', name: 'Song', value: 9 });
    recap.habits.on_repeat = { track_id: 1, title: 'Loop', artist: 'A', plays: 7, date: 'd' };
    expect(pickHeadline(recap, 'tracks')).toMatchObject({ key: 'on_repeat', name: 'Loop', value: 7 });
  });

  it('tells a loyal listener from a casual one', () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('Band', { plays: 12, share: 0.3 })];
    });
    expect(pickHeadline(recap, 'artists')).toMatchObject({ key: 'loyal_artist', name: 'Band' });
    recap.tops.artists[0].share = 0.1;
    expect(pickHeadline(recap, 'artists')).toMatchObject({ key: 'top_artist', value: 12 });
  });

  it('reports rhythm, habits, sound and library facts', () => {
    const recap = listenedRecap((r) => {
      r.rhythm.peak_hour = 22;
      r.habits.sessions = 8;
      r.sound.avg_bpm = 117.4;
      r.totals.new_tracks = 12;
    });
    expect(pickHeadline(recap, 'rhythm')).toMatchObject({ key: 'peak_hour', value: 22 });
    expect(pickHeadline(recap, 'habits')).toMatchObject({ key: 'sessions', value: 8 });
    recap.habits.longest_streak_days = 5;
    expect(pickHeadline(recap, 'habits')).toMatchObject({ key: 'streak', value: 5 });
    expect(pickHeadline(recap, 'sound')).toMatchObject({ key: 'avg_bpm', value: 117 });
    expect(pickHeadline(recap, 'library')).toMatchObject({ key: 'new_tracks', value: 12 });
  });
});
