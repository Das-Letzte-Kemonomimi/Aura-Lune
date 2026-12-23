import { describe, it, expect } from 'vitest';
import { busiestHour, derivePersonas, deltaPercent, rankMovement } from './recapModel';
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

describe('busiestHour', () => {
  it('finds the hour with the most listening', () => {
    expect(busiestHour([0, 5, 9, 9])).toBe(2);
    expect(busiestHour([0, 0])).toBeNull();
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
    many.totals.has_baseline = false;
    expect(derivePersonas(many), 'everything is new in a new history').toEqual([]);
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
      r.habits.album_share = 0.8;
    });
    expect(derivePersonas(purist)[0].key).toBe('album_purist');
    const shuffled = listenedRecap((r) => {
      r.habits.shuffle_share = 0.7;
      r.habits.completion_rate = 0.95;
    });
    expect(derivePersonas(shuffled)[0].key).toBe('shuffle_spirit');
  });

  it('keeps only the two strongest personas, strongest first', () => {
    const recap = listenedRecap((r) => {
      r.audiophile.hires_share = 0.55; // score 0.1
      r.tops.artists = [topItem('A', { share: 0.5 })]; // 0.71
      r.habits.on_repeat = { track_id: 1, title: 'T', artist: 'A', plays: 8, date: 'd' }; // 0.3
      // Twice its threshold, but still far from a constant tinkerer: 0.25.
      r.audiophile.dsp.tempo_ms = r.totals.listened_ms * 0.2;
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
