import { describe, expect, it } from 'vitest';
import type { TrackRecord } from '../types/player';
import { placeholderTrack, rangeExportPath, resolveExportRange } from './transcodeRequest';

describe('resolveExportRange', () => {
  it('prefers what was typed over the loop points', () => {
    expect(resolveExportRange('0:10.000', '0:20.000', 1_000, 2_000)).toEqual({ startMs: 10_000, endMs: 20_000 });
  });

  it('falls back to the loop points, then to the whole track', () => {
    expect(resolveExportRange('', '', 1_000, 2_000)).toEqual({ startMs: 1_000, endMs: 2_000 });
    expect(resolveExportRange('', '', null, null)).toEqual({ startMs: 0, endMs: null });
  });
});

describe('rangeExportPath', () => {
  it('names the range and replaces the one of an earlier export', () => {
    expect(rangeExportPath('file:///music/song.flac', 'Opus', { startMs: 500, endMs: null })).toBe('/music/song_loop_500-end.opus');
    expect(rangeExportPath('/music/song_loop_500-end.opus', 'Wav', { startMs: 0, endMs: 900 })).toBe('/music/song_loop_0-900.wav');
    expect(rangeExportPath('/music/song_loop_0-900.wav', 'Flac', null)).toBe('/music/song.flac');
  });

  it('never names the source itself', () => {
    expect(rangeExportPath('/music/song.flac', 'Flac', null)).toBe('/music/song_converted.flac');
    expect(rangeExportPath('/music/song_loop_0-900.wav', 'Wav', { startMs: 0, endMs: 900 })).toBe(
      '/music/song_loop_0-900_converted.wav',
    );
  });
});

describe('placeholderTrack', () => {
  const source = { duration_ms: 60_000, artist: 'Artist' } as TrackRecord;

  it('counts the range and the speed into the length', () => {
    const track = placeholderTrack({ path: '/out/take.wav', format: 'Wav', source, range: { startMs: 10_000, endMs: 30_000 }, speed: 2 });
    expect(track).toMatchObject({ title: 'take', artist: 'Artist', format: 'wav', duration_ms: 10_000 });
  });

  it('takes the length of the source without an end', () => {
    const track = placeholderTrack({ path: '/out/take.wav', format: 'Wav', source, range: { startMs: 10_000, endMs: null }, speed: 1 });
    expect(track.duration_ms).toBe(60_000);
  });
});
