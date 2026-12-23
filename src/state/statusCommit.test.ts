// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { shouldCommitStatus } from './statusCommit';
import { DEFAULT_PLAYBACK_STATUS } from '../types/player';
import type { PlaybackStatus } from '../types/playback';

const base: PlaybackStatus = {
  ...(DEFAULT_PLAYBACK_STATUS as PlaybackStatus),
  state: 'Playing',
  position_ms: 10_000,
  spectrum: [0.1, 0.2],
};

describe('shouldCommitStatus', () => {
  it('skips frames where only live position or spectrum changed (even across whole seconds or loops)', () => {
    expect(shouldCommitStatus(base, { ...base, position_ms: 10_100, spectrum: [0.5, 0.9] })).toBe(false);
    expect(shouldCommitStatus(base, { ...base, position_ms: 25_000, spectrum: [0.2, 0.4] })).toBe(false);
    expect(shouldCommitStatus(base, { ...base, position_ms: 0 })).toBe(false);
  });

  it('commits on any structural change', () => {
    expect(shouldCommitStatus(base, { ...base, state: 'Paused' })).toBe(true);
    expect(shouldCommitStatus(base, { ...base, is_loading: true })).toBe(true);
    expect(shouldCommitStatus(base, { ...base, processing_stages: ['limiter'] })).toBe(true);
    expect(shouldCommitStatus(base, { ...base, replaygain_status: [1, 1, true] })).toBe(true);
    expect(
      shouldCommitStatus(base, {
        ...base,
        equalizer_bands: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      } as PlaybackStatus)
    ).toBe(true);
  });

  it('leaves the volume to the live store', () => {
    expect(shouldCommitStatus(base, { ...base, volume: 0.42 })).toBe(false);
  });

  it('compares the contents of nested objects', () => {
    const current_track = { id: 'q1', track_id: 1, uri: 'a', title: 'A', artist: 'B', album: null, duration_ms: 1 };
    const playing = { ...base, current_track };
    expect(shouldCommitStatus(playing, { ...base, current_track: { ...current_track } })).toBe(false);
    expect(shouldCommitStatus(playing, { ...base, current_track: { ...current_track, title: 'New' } })).toBe(true);
    expect(shouldCommitStatus(playing, { ...base, current_track: null })).toBe(true);
    const capabilities = { ...base.capabilities, supports_formants: !base.capabilities.supports_formants };
    expect(shouldCommitStatus(base, { ...base, capabilities })).toBe(true);
  });

  it('commits when the output format changes, even with the same track', () => {
    const audio_path = {
      source_sample_rate: 44_100,
      source_channels: 2,
      dsp_latency_ms: 0,
      sink: 'pulsesink',
      output_format: 'S32LE',
      output_sample_rate: 44_100,
      buffer_ms: 600,
    };
    const playing = { ...base, audio_path };
    expect(shouldCommitStatus(playing, { ...base, audio_path: { ...audio_path } })).toBe(false);
    expect(shouldCommitStatus(playing, { ...base, audio_path: { ...audio_path, output_sample_rate: 48_000 } })).toBe(true);
  });

  it('treats structurally equal objects as unchanged', () => {
    const copy = JSON.parse(JSON.stringify(base)) as PlaybackStatus;
    expect(shouldCommitStatus(base, copy)).toBe(false);
  });
});
