// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TrackRecord } from '../../types/library';
import { computeLibraryComposition } from './statsModel';

const track = (over: Partial<TrackRecord>): TrackRecord =>
  ({ id: 1, title: 't', artist: 'A', format: 'flac', duration_ms: 1000, sample_rate: 44100, ...over }) as TrackRecord;

describe('computeLibraryComposition', () => {
  it('splits formats by count, largest first, and counts hi-res files', () => {
    const stats = computeLibraryComposition([
      track({ id: 1, format: 'flac', bit_depth: 24 }),
      track({ id: 2, format: 'mp3' }),
      track({ id: 3, format: 'flac' }),
      track({ id: 4, format: '' }),
    ]);
    expect(stats.totalTracks).toBe(4);
    expect(stats.formatBreakdown).toEqual([
      { format: 'FLAC', count: 2, percent: 50 },
      { format: 'MP3', count: 1, percent: 25 },
      { format: 'OTHER', count: 1, percent: 25 },
    ]);
    expect(stats.hiResCount).toBe(1);
  });

  it('is empty for an empty library', () => {
    expect(computeLibraryComposition([])).toEqual({ totalTracks: 0, formatBreakdown: [], hiResCount: 0 });
  });
});
