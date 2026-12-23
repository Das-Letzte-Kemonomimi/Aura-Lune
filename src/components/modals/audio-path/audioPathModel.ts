import type { Translations } from '../../../i18n';
import type { AudioOutputs, AudioSinkKind } from '../../../types/audioDevices';
import type { PlaybackStatus, ProcessingStage } from '../../../types/playback';
import { isBitPerfect, isOutputConversion } from '../../../utils/bitPerfect';
import { fmt } from '../../../utils/fmt';
import { bitDepthLabel, currentSink, routedThrough, targetSink } from '../../../views/settings/audio/outputModel';
import { formatHz } from '../../player/audio-report/audioReportModel';

export interface AudioPathTrackInfo {
  id?: number;
  path?: string;
  format?: string | null;
  sample_rate?: number | null;
  bit_depth?: number | null;
  channels?: number | null;
}

export type PathVerdict = 'bit-perfect' | 'processed' | 'idle' | 'unknown';

/** Where a stage is set up. */
export type StageTarget = 'dsp' | 'parametricEq' | 'dynamics' | 'playbackSettings';

/** A fixed point of the path: where the sound comes from, leaves the player, and is heard. */
export interface PathPoint {
  kind: 'point';
  id: 'file' | 'output' | 'device';
  label: string;
  value: string;
  note?: string;
  sinkKind?: AudioSinkKind;
}

/** Something between two points that changes the sound. */
export interface PathStage {
  kind: 'stage';
  id: ProcessingStage;
  label: string;
  value?: string;
  /** Why the stage cannot be switched off here. */
  note?: string;
  canTurnOff: boolean;
  target?: StageTarget;
}

export interface AudioPathView {
  verdict: PathVerdict;
  stages: PathStage[];
  file: PathPoint | null;
  output: PathPoint | null;
  device: PathPoint | null;
  /** Whether "Reset to bit-perfect" would switch something off. */
  canReset: boolean;
}

export interface AudioPathInput {
  status: PlaybackStatus;
  track: AudioPathTrackInfo | null | undefined;
  outputs: AudioOutputs | null;
  /** The user's own preamp; the equalizers can add theirs. */
  preampDb: number;
  loc: Translations;
}

const TARGETS: Partial<Record<ProcessingStage, StageTarget>> = {
  replay_gain: 'playbackSettings',
  crossfade: 'playbackSettings',
  dsp_engine: 'dsp',
  pitch_tempo: 'dsp',
  reverb: 'dsp',
  graphic_eq: 'dsp',
  preamp: 'dsp',
  parametric_eq: 'parametricEq',
  bass_boost: 'dsp',
  compressor: 'dynamics',
  saturator: 'dynamics',
  stereo_widener: 'dsp',
  crossfeed: 'dsp',
  limiter: 'dsp',
};

const ENGINE_NAMES = { Bypass: 'Bypass', RubberBand: 'Rubber Band', SoundTouch: 'SoundTouch' } as const;

const joined = (parts: readonly (string | 0 | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');

/**
 * The library record of the file that plays. The app's current track can fall back to the library
 * selection, which says nothing about a radio stream.
 */
function playingFile(status: PlaybackStatus, track: AudioPathTrackInfo | null | undefined) {
  const item = status.current_track;
  if (!item || !track) return null;
  const isSame = item.track_id != null ? track.id === item.track_id : track.path === item.uri;
  return isSame ? track : null;
}

function filePoint({ status, track, loc }: AudioPathInput): PathPoint | null {
  const t = loc.audioPath;
  if (!status.current_track) return null;
  const file = playingFile(status, track);
  const path = status.audio_path;
  const rate = file?.sample_rate || path?.source_sample_rate;
  const channels = file?.channels || path?.source_channels;
  const isStream = /^https?:/i.test(status.current_track.uri);
  const value = joined([
    file?.format?.toUpperCase(),
    file?.bit_depth && `${file.bit_depth}-bit`,
    rate && formatHz(rate),
    channels && (channels === 2 ? t.stereo : `${channels} ch`),
  ]);
  return { kind: 'point', id: 'file', label: isStream ? t.stream : t.file, value: value || t.unknown };
}

function outputPoint({ status, loc }: AudioPathInput): PathPoint | null {
  const t = loc.audioPath;
  const path = status.audio_path;
  if (!path) return null;
  const value = joined([
    bitDepthLabel(path.output_format) ?? path.output_format,
    path.output_sample_rate && formatHz(path.output_sample_rate),
    fmt(t.buffer, path.buffer_ms),
  ]);
  return { kind: 'point', id: 'output', label: t.playerOutput, value };
}

function devicePoint({ status, outputs, loc }: AudioPathInput): PathPoint | null {
  const { audioPath: t, settings } = loc;
  const base = { kind: 'point', id: 'device', label: t.device } as const;
  const receiver = outputs ? currentSink(outputs) : undefined;
  if (!outputs || !receiver) {
    // The device list is not there (yet): name the output element, the only thing that is known.
    const element = status.audio_path?.sink;
    return element ? { ...base, value: element } : null;
  }
  // An effects app takes the stream first; the listener still hears the device behind it.
  const effects = routedThrough(outputs);
  const device = (effects && targetSink(outputs)) ?? receiver;
  const playerRate = status.audio_path?.output_sample_rate;
  // A device can rest at another rate and switch when playback starts.
  const resampledTo =
    status.state === 'Playing' && playerRate && receiver.sample_rate_hz && receiver.sample_rate_hz !== playerRate
      ? receiver.sample_rate_hz
      : null;
  const notes = [
    effects && fmt(settings.output.routedThrough, effects.label),
    resampledTo && fmt(t.deviceResamples, formatHz(resampledTo)),
  ].filter(Boolean);
  return {
    ...base,
    value: joined([
      device.label,
      settings.output.kind[device.kind],
      device.sample_rate_hz && formatHz(device.sample_rate_hz),
    ]),
    note: notes.join(' ') || undefined,
    sinkKind: device.kind,
  };
}

function stageValue(id: ProcessingStage, { status, track, loc }: AudioPathInput): string | undefined {
  const t = loc.audioPath;
  const path = status.audio_path;
  switch (id) {
    case 'replay_gain': {
      const mode = status.replaygain_config?.mode;
      return mode === 'Track' ? t.modeTrack : mode === 'Album' ? t.modeAlbum : undefined;
    }
    case 'dsp_engine': {
      const { tempo_ratio: tempo, pitch_semitones: pitch, rate_ratio: rate } = status;
      const latency = path?.dsp_latency_ms;
      return joined([
        ENGINE_NAMES[status.engine],
        Math.abs(tempo * rate - 1) > 0.001 && `${(tempo * rate).toFixed(2)}x`,
        Math.abs(pitch) > 0.01 && `${pitch > 0 ? '+' : ''}${pitch.toFixed(1)} st`,
        latency != null && fmt(t.delay, latency.toFixed(0)),
      ]);
    }
    case 'graphic_eq': {
      const bands = status.equalizer_bands?.length;
      return bands ? fmt(t.bands, bands) : undefined;
    }
    case 'resample': {
      const from = path?.source_sample_rate;
      const to = path?.output_sample_rate;
      return from && to ? `${formatHz(from)} → ${formatHz(to)}` : undefined;
    }
    case 'sample_format': {
      const from = playingFile(status, track)?.bit_depth;
      const to = bitDepthLabel(path?.output_format ?? null);
      return from && to ? `${from}-bit → ${to}` : (to ?? undefined);
    }
    default:
      return undefined;
  }
}

/** Why the stage has no switch of its own; `undefined` when it has one. */
function lockedNote(id: ProcessingStage, { status, preampDb, loc }: AudioPathInput): string | undefined {
  const t = loc.audioPath;
  if (isOutputConversion(id)) return t.outputNeeds;
  if (id === 'volume') return t.volumeHint;
  if (id === 'preamp' && preampDb === 0) return t.preampFromEq;
  const hasReplayGain = status.processing_stages?.includes('replay_gain');
  if (id === 'limiter' && hasReplayGain && status.limiter_enabled === false) return t.limiterHeld;
  return undefined;
}

/** Everything the inspector shows: the verdict and the path from the file to the device. */
export function audioPathView(input: AudioPathInput): AudioPathView {
  const { status, loc } = input;
  const reported = status.processing_stages;
  const stages = (reported ?? [])
    // Tempo and pitch are applied by the engine, so its row carries them.
    .filter((id) => id !== 'pitch_tempo' || !reported?.includes('dsp_engine'))
    .map((id): PathStage => {
      const note = lockedNote(id, input);
      return {
        kind: 'stage',
        id,
        label: loc.audioPath.stages[id],
        value: stageValue(id, input),
        note,
        canTurnOff: note === undefined,
        target: TARGETS[id],
      };
    });

  const verdict: PathVerdict = !status.current_track
    ? 'idle'
    : reported === undefined
      ? 'unknown'
      : isBitPerfect(status)
        ? 'bit-perfect'
        : 'processed';

  return {
    verdict,
    stages,
    file: filePoint(input),
    output: outputPoint(input),
    device: devicePoint(input),
    canReset: stages.some((stage) => stage.id !== 'volume' && !isOutputConversion(stage.id)),
  };
}
