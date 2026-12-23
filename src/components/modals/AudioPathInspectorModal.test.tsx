// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { AudioPathInspectorModal, type AudioPathTrackInfo } from './AudioPathInspectorModal';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import type { AudioPathInfo, PlaybackStatus, ProcessingStage } from '../../types/playback';
import { fmt } from '../../utils/fmt';

const loc = getTranslations('en');

const PLAYING_ITEM = {
  id: 'q1',
  track_id: 7,
  uri: '/music/song.flac',
  title: 'Song',
  artist: 'Artist',
  album: null,
  duration_ms: 1000,
};

const LIBRARY_TRACK: AudioPathTrackInfo = {
  id: 7,
  path: '/music/song.flac',
  format: 'flac',
  sample_rate: 96_000,
  bit_depth: 24,
  channels: 2,
};

const MEASURED: AudioPathInfo = {
  source_sample_rate: 96_000,
  source_channels: 2,
  dsp_latency_ms: 0,
  sink: 'wasapi2sink',
  output_format: 'S32LE',
  output_sample_rate: 48_000,
  buffer_ms: 600,
};

const PLAYING: PlaybackStatus = {
  ...DEFAULT_PLAYBACK_STATUS,
  state: 'Playing',
  engine: 'Bypass',
  processing_stages: [],
  current_track: PLAYING_ITEM,
  audio_path: MEASURED,
};

function modal(status: Partial<PlaybackStatus>, track: AudioPathTrackInfo | null = LIBRARY_TRACK) {
  return (
    <AudioPathInspectorModal
      isOpen
      onClose={vi.fn()}
      onResetBitPerfect={vi.fn()}
      currentLang="en"
      status={{ ...PLAYING, ...status }}
      currentTrack={track}
    />
  );
}

/** The value shown next to `label` in the section called `section`. */
function shown(section: string, label: string): string | null | undefined {
  const region = screen.getByRole('region', { name: section });
  return within(region).getByText(label).nextElementSibling?.textContent;
}

const source = (label: string) => shown(loc.audioPath.inputSource, label);
const dsp = (label: string) => shown(loc.audioPath.dspProcessing, label);
const output = (label: string) => shown(loc.audioPath.outputSink, label);

describe('AudioPathInspectorModal', () => {
  afterEach(cleanup);

  it('shows the file, the output and the buffer as they are', () => {
    render(modal({}));

    expect(source(loc.audioPath.format)).toBe('FLAC');
    expect(source(loc.audioPath.sampleRate)).toBe('96 kHz');
    expect(source(loc.audioPath.bitDepth)).toBe('24-bit');
    expect(source(loc.audioPath.channels)).toBe(loc.audioPath.stereo);
    expect(dsp(loc.audioPath.dspLatency)).toBe('0.0 ms');
    expect(output(loc.audioPath.outputFormat)).toBe('S32LE');
    expect(output(loc.audioPath.sampleRate)).toBe('48 kHz');
    expect(output(loc.audioPath.playerBuffer)).toBe('600 ms');
    expect(screen.getByText('wasapi2sink')).toBeTruthy();
  });

  it('says unknown where nothing has been measured', () => {
    render(modal({ audio_path: undefined, current_track: null }, null));

    for (const value of [
      source(loc.audioPath.format),
      source(loc.audioPath.sampleRate),
      source(loc.audioPath.bitDepth),
      source(loc.audioPath.channels),
      dsp(loc.audioPath.dspLatency),
      output(loc.audioPath.outputFormat),
      output(loc.audioPath.sampleRate),
      output(loc.audioPath.playerBuffer),
    ]) {
      expect(value).toBe(loc.audioPath.unknown);
    }
  });

  it('follows the output when the next track changes its format', () => {
    const { rerender } = render(modal({}));
    expect(output(loc.audioPath.sampleRate)).toBe('48 kHz');

    rerender(modal({ audio_path: { ...MEASURED, output_format: 'S16LE', output_sample_rate: 44_100 } }));

    expect(output(loc.audioPath.outputFormat)).toBe('S16LE');
    expect(output(loc.audioPath.sampleRate)).toBe('44.1 kHz');
  });

  it('uses what the decoder reports for a stream, not the track selected in the library', () => {
    const radio = { ...PLAYING_ITEM, track_id: null, uri: 'https://radio.example/stream' };
    render(modal({ current_track: radio, audio_path: { ...MEASURED, source_sample_rate: 44_100, source_channels: 1 } }));

    expect(source(loc.audioPath.sampleRate)).toBe('44.1 kHz');
    expect(source(loc.audioPath.channels)).toBe('1 ch');
    expect(source(loc.audioPath.format)).toBe(loc.audioPath.unknown);
    expect(source(loc.audioPath.bitDepth)).toBe(loc.audioPath.unknown);
  });

  it('shows the tempo and pitch that are applied, not the values Bypass keeps for later', () => {
    const stored = { tempo_ratio: 1.25, pitch_semitones: 2 };
    const { rerender } = render(modal(stored));
    expect(dsp(loc.audioPath.tempo)).toBe('1.00x');
    expect(dsp(loc.audioPath.pitch)).toBe('+0.0 st');

    rerender(modal({ ...stored, engine: 'SoundTouch', audio_path: { ...MEASURED, dsp_latency_ms: 46.44 } }));
    expect(dsp(loc.audioPath.tempo)).toBe('1.25x');
    expect(dsp(loc.audioPath.pitch)).toBe('+2.0 st');
    expect(dsp(loc.audioPath.dspLatency)).toBe('46.4 ms');
  });

  it('names the equalizers that are on', () => {
    const bands = new Array<number>(10).fill(0);
    const graphic = fmt(loc.audioPath.activeBands, bands.length);
    const { rerender } = render(modal({ equalizer_bands: bands }));
    expect(dsp(loc.audioPath.equalizer)).toBe(loc.audioPath.eqOff);

    rerender(modal({ equalizer_bands: bands, equalizer_enabled: true }));
    expect(dsp(loc.audioPath.equalizer)).toBe(graphic);

    rerender(modal({ equalizer_bands: bands, equalizer_enabled: true, parametric_eq_enabled: true }));
    expect(dsp(loc.audioPath.equalizer)).toBe(`${graphic} + ${loc.audioPath.stages.parametric_eq}`);
  });

  const renderStages = (stages: ProcessingStage[]) => render(modal({ processing_stages: stages }));

  it('shows the bit-perfect badge when nothing changes the audio', () => {
    renderStages([]);

    expect(screen.getByText(loc.audioPath.badgeBitPerfect)).toBeTruthy();
    expect(screen.getByText(loc.audioPath.bitPerfectSummary)).toBeTruthy();
  });

  it('names every stage that breaks bit-perfect, even with the engine bypassed', () => {
    renderStages(['replay_gain', 'limiter']);

    expect(screen.getByText(loc.audioPath.badgeProcessed)).toBeTruthy();
    const list = screen.getByRole('list', { name: loc.audioPath.activeStages });
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      loc.audioPath.stages.replay_gain,
      loc.audioPath.stages.limiter,
    ]);
    expect(screen.getByRole('button', { name: loc.audioPath.resetBtn })).toBeTruthy();
  });

  it('names conversions for the output and offers no reset, which could not remove them', () => {
    renderStages(['resample', 'channel_mix', 'sample_format', 'volume']);

    expect(screen.getByText(loc.audioPath.badgeProcessed)).toBeTruthy();
    const list = screen.getByRole('list', { name: loc.audioPath.activeStages });
    expect([...list.children].map((item) => item.textContent)).toEqual([
      'Resampling',
      'Channel mixing',
      'Sample format conversion',
      loc.audioPath.stages.volume,
    ]);
    expect(screen.queryByRole('button', { name: loc.audioPath.resetBtn })).toBeNull();
  });

  it('offers no reset when only the volume is below 100%', () => {
    renderStages(['volume']);

    expect(screen.getByText(loc.audioPath.stages.volume)).toBeTruthy();
    expect(screen.queryByRole('button', { name: loc.audioPath.resetBtn })).toBeNull();
  });
});
