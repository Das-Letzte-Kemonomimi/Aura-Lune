// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TrackRecord } from '../../../types/player';
import type { DspCombinationInfo } from '../../dsp/DspStudioView';
import { counterText, dspChangeText, formatReadout } from './playerDisplayModel';

describe('counterText', () => {
  it('shows the time played or the time left', () => {
    expect(counterText(75, 240_000, false)).toBe('01:15');
    expect(counterText(75, 240_000, true)).toBe('02:45');
  });

  it('never counts below zero and adds hours for long recordings', () => {
    expect(counterText(300, 240_000, true)).toBe('00:00');
    expect(counterText(3_725, null, false)).toBe('1:02:05');
  });
});

describe('formatReadout', () => {
  const track = (extra: Partial<TrackRecord>) => ({ format: 'flac', duration_ms: 200_000, file_size: 0, ...extra }) as TrackRecord;

  it('names bit depth and sample rate, or the bitrate of a lossy file', () => {
    expect(formatReadout(track({ bit_depth: 24, sample_rate: 96_000 }))).toBe('FLAC 24/96 kHz');
    expect(formatReadout(track({ format: 'mp3', sample_rate: 44_100, bit_depth: null, file_size: 8_000_000 }))).toBe('MP3 320 kbps');
  });

  it('is empty without a library track', () => {
    expect(formatReadout(null)).toBeNull();
  });
});

describe('dspChangeText', () => {
  const dsp = (totalSpeedRatio: number, totalPitchSemitones: number) => ({ totalSpeedRatio, totalPitchSemitones }) as DspCombinationInfo;

  it('lists only what is changed', () => {
    expect(dspChangeText(dsp(1, 0))).toBe('');
    expect(dspChangeText(dsp(1.25, 3.86))).toBe('1.25x +3.9 st');
    expect(dspChangeText(dsp(1, -2))).toBe('-2.0 st');
  });
});
