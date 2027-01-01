import { describe, expect, it } from 'vitest';
import type { TrackRecord } from '../types/player';
import { placeholderTrack, rangeExportPath, resolveExportRange } from './transcodeRequest';

describe('resolveExportRange', () => {
  it('reads the typed points', () => {
    expect(resolveExportRange('0:10.000', '0:20.000')).toEqual({ startMs: 10_000, endMs: 20_000 });
  });

  it('takes an empty field as the start or the end of the track', () => {
    expect(resolveExportRange('', '0:20.000')).toEqual({ startMs: 0, endMs: 20_000 });
    expect(resolveExportRange('0:10.000', '')).toEqual({ startMs: 10_000, endMs: null });
  });
});

describe('rangeExportPath', () => {
  it('keeps the folder of a source without an extension whose folder name has a dot', () => {
    expect(rangeExportPath('/music/v1.2/song', 'Opus', { startMs: 0, endMs: 500 })).toBe('/music/v1.2/song_loop_0-500.opus');
  });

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
