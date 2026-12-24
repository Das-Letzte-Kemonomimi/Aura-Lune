import { describe, expect, it } from 'vitest';
import { getTranslations } from '../../../i18n';
import type { AudioOutputs, AudioSink } from '../../../types/audioDevices';
import type { AudioPathInfo, PlaybackStatus, ProcessingStage } from '../../../types/playback';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import { fmt } from '../../../utils/fmt';
import { type AudioPathInput, audioPathView } from './audioPathModel';

const loc = getTranslations('en');
const t = loc.audioPath;

const MEASURED: AudioPathInfo = {
  source_sample_rate: 96_000,
  source_channels: 2,
  dsp_latency_ms: 0,
  sink: 'pulsesink',
  output_format: 'S24_32LE',
  output_sample_rate: 48_000,
  buffer_ms: 600,
};

const PLAYING: PlaybackStatus = {
  ...DEFAULT_PLAYBACK_STATUS,
  state: 'Playing',
  engine: 'Bypass',
  processing_stages: [],
  audio_path: MEASURED,
  current_track: {
    id: 'q1',
    track_id: 7,
    uri: '/music/song.flac',
    title: 'Song',
    artist: 'Artist',
    album: null,
    duration_ms: 1000,
  },
};

const TRACK = { id: 7, path: '/music/song.flac', format: 'flac', sample_rate: 96_000, bit_depth: 24, channels: 2 };

const DAC: AudioSink = {
  name: 'dac',
  label: 'FiiO K7',
  detail: null,
  kind: 'usb',
  sample_rate_hz: 48_000,
  sample_format: 's32le',
};

const onDac = (sink: Partial<AudioSink> = {}): AudioOutputs => ({
  outputs: [{ ...DAC, ...sink }],
  system_default: 'dac',
  selected: null,
  active: 'dac',
  can_select: true,
});

function view(status: Partial<PlaybackStatus> = {}, input: Partial<AudioPathInput> = {}) {
  return audioPathView({ status: { ...PLAYING, ...status }, track: TRACK, outputs: onDac(), preampDb: 0, loc, ...input });
}

const stage = (stages: ProcessingStage[], id: ProcessingStage, status: Partial<PlaybackStatus> = {}, preampDb = 0) =>
  view({ processing_stages: stages, ...status }, { preampDb }).stages.find((s) => s.id === id);

describe('audioPathView', () => {
  it('gives one of four verdicts', () => {
    expect(view().verdict).toBe('bit-perfect');
    expect(view({ processing_stages: ['volume'] }).verdict).toBe('processed');
    expect(view({ processing_stages: undefined }).verdict).toBe('unknown');
    expect(view({ current_track: null }).verdict).toBe('idle');
  });

  it('describes the file, what leaves the player and the device', () => {
    const path = view();

    expect(path.file).toMatchObject({ label: t.file, value: `FLAC · 24-bit · 96 kHz · ${t.stereo}` });
    expect(path.output?.value).toBe(`24-bit · 48 kHz · ${fmt(t.buffer, 600)}`);
    expect(path.device).toMatchObject({ value: 'FiiO K7 · USB · 48 kHz', note: undefined });
  });

  it('uses what the decoder reports for a stream, not the track selected in the library', () => {
    const radio = { ...PLAYING.current_track!, track_id: null, uri: 'https://radio.example/stream' };
    const { file } = view({
      current_track: radio,
      audio_path: { ...MEASURED, source_sample_rate: 44_100, source_channels: 1 },
    });

    expect(file).toMatchObject({ label: t.stream, value: '44.1 kHz · 1 ch' });
  });

  it('says unknown when nothing about the file is known', () => {
    expect(view({ audio_path: undefined }, { track: null }).file?.value).toBe(t.unknown);
  });

  it('lists the stages in the order of the engine', () => {
    const stages: ProcessingStage[] = ['replay_gain', 'resample', 'graphic_eq', 'volume'];
    expect(view({ processing_stages: stages }).stages.map((s) => s.id)).toEqual(stages);
  });

  it('shows tempo and pitch in the row of the engine that applies them', () => {
    const { stages } = view({
      processing_stages: ['dsp_engine', 'pitch_tempo'],
      engine: 'RubberBand',
      tempo_ratio: 1.25,
      pitch_semitones: 2,
      audio_path: { ...MEASURED, dsp_latency_ms: 46.4 },
    });

    expect(stages).toHaveLength(1);
    expect(stages[0].value).toBe(`Rubber Band R2 · 1.25x · +2.0 st · ${fmt(t.delay, 46)}`);
  });

  it('shows from what to what the output converts, and offers no switch for it', () => {
    expect(stage(['resample'], 'resample')).toMatchObject({
      value: '96 kHz → 48 kHz',
      canTurnOff: false,
      note: t.outputNeeds,
    });
    const to16 = { audio_path: { ...MEASURED, output_format: 'S16LE' } };
    expect(stage(['sample_format'], 'sample_format', to16)?.value).toBe('24-bit → 16-bit');
  });

  it('explains the volume instead of offering to jump to full volume', () => {
    expect(stage(['volume'], 'volume')).toMatchObject({ canTurnOff: false, note: t.volumeHint });
  });

  it('offers to turn the limiter off unless ReplayGain holds it on', () => {
    const both: ProcessingStage[] = ['replay_gain', 'limiter'];
    expect(stage(both, 'limiter', { limiter_enabled: true })?.canTurnOff).toBe(true);
    expect(stage(both, 'limiter', { limiter_enabled: false })).toMatchObject({ canTurnOff: false, note: t.limiterHeld });
  });

  it('offers to turn the preamp off only when the user set one', () => {
    expect(stage(['preamp'], 'preamp', {}, -3)?.canTurnOff).toBe(true);
    expect(stage(['preamp'], 'preamp', {}, 0)).toMatchObject({ canTurnOff: false, note: t.preampFromEq });
  });

  it('offers a reset only when it would switch something off', () => {
    expect(view({ processing_stages: ['resample', 'channel_mix', 'sample_format', 'volume'] }).canReset).toBe(false);
    expect(view({ processing_stages: ['volume', 'limiter'] }).canReset).toBe(true);
  });

  it('says when the system converts the sound for the device, but only while playing', () => {
    const outputs = onDac({ sample_rate_hz: 192_000 });

    expect(view({}, { outputs }).device?.note).toBe(fmt(t.deviceResamples, '192 kHz'));
    expect(view({ state: 'Paused' }, { outputs }).device?.note).toBeUndefined();
  });

  it('names the effects app that sits before the device', () => {
    const effects: AudioSink = { ...DAC, name: 'ee', label: 'Easy Effects', kind: 'virtual' };
    const outputs: AudioOutputs = { ...onDac(), outputs: [DAC, effects], active: 'ee' };
    const { device } = view({}, { outputs });

    expect(device?.value).toContain('FiiO K7');
    expect(device?.note).toBe(fmt(loc.settings.output.routedThrough, 'Easy Effects'));
  });

  it('falls back to the output element while the devices are unknown', () => {
    expect(view({}, { outputs: null }).device?.value).toBe('pulsesink');
  });
});
