import type { Translations } from '../../../i18n';
import type { AudioSystemHealth, PluginHealth } from '../../../types/diagnostics';
import { fmt } from '../../../utils/fmt';
import { formatHz } from '../../player/audio-report/audioReportModel';

export interface HealthProblem {
  id: string;
  /** `error`: playback or the library is broken. `warning`: one feature is missing. */
  severity: 'error' | 'warning';
  title: string;
  /** What to do about it. */
  fix: string;
  /** The technical reason, for a report. */
  reason?: string;
}

export interface HealthRow {
  id: string;
  label: string;
  value: string;
}

export interface HealthResult {
  problems: HealthProblem[];
  passed: HealthRow[];
  details: HealthRow[];
}

export const FORMAT_NAMES: Record<string, string> = {
  flac: 'FLAC',
  mp3: 'MP3',
  aac: 'AAC / M4A',
  alac: 'ALAC',
  vorbis: 'Ogg Vorbis',
  opus: 'Opus',
  wav: 'WAV',
  aiff: 'AIFF',
  wavpack: 'WavPack',
  ape: 'APE',
};

export const ENGINE_NAMES = { RubberBand: 'Rubber Band', SoundTouch: 'SoundTouch' } as const;

const formatName = ({ id }: PluginHealth) => FORMAT_NAMES[id] ?? id;
const works = (plugin: PluginHealth) => plugin.missing_sets.length === 0;

/** Turns what the backend measured into problems with a fix, and what works. */
export function healthResult(health: AudioSystemHealth, loc: Translations): HealthResult {
  const t = loc.healthCheck;
  const { output, engines, database } = health;
  const problems: HealthProblem[] = [];
  const passed: HealthRow[] = [];

  const effectName = ({ id }: PluginHealth) =>
    id === 'reverb' || id === 'crossfeed' ? loc.audioPath.stages[id] : id;
  const pluginFix = (sets: readonly string[]) =>
    health.bundled_plugins ? t.reinstallApp : fmt(t.installPlugins, sets.join(', '));
  /** A passed row, unless nothing in it works. */
  const pass = (id: string, label: string, values: readonly string[]) => {
    if (values.length > 0) passed.push({ id, label, value: values.join(', ') });
  };

  const hasOutput = output.element !== null && output.element !== 'fakesink' && output.device_count !== 0;
  if (hasOutput) {
    pass('output', t.output, [[output.backend_name, output.backend_version].filter(Boolean).join(' ')]);
  } else {
    problems.push({ id: 'output', severity: 'error', title: t.noOutput, fix: t.noOutputHint });
  }

  if (database.problems.length > 0) {
    problems.push({
      id: 'database',
      severity: 'error',
      title: t.databaseDamaged,
      fix: fmt(t.databaseHint, loc.settings.nav.data),
      reason: database.problems[0],
    });
  }

  for (const { engine, error } of engines) {
    if (error === null) continue;
    problems.push({
      id: engine,
      severity: 'error',
      title: fmt(t.engineBroken, ENGINE_NAMES[engine]),
      fix: t.engineHint,
      reason: error,
    });
  }
  pass('engines', t.engines, engines.filter((e) => e.error === null).map((e) => ENGINE_NAMES[e.engine]));

  // Formats that one install brings back are one problem, not three.
  const missingFormats = new Map<string, PluginHealth[]>();
  for (const format of health.formats.filter((f) => !works(f))) {
    const key = format.missing_sets.join(', ');
    missingFormats.set(key, [...(missingFormats.get(key) ?? []), format]);
  }
  for (const [sets, formats] of missingFormats) {
    problems.push({
      id: `formats-${sets}`,
      severity: 'warning',
      title: fmt(t.formatsMissing, formats.map(formatName).join(', ')),
      fix: pluginFix(formats[0].missing_sets),
    });
  }
  pass('formats', t.formats, health.formats.filter(works).map(formatName));

  for (const effect of health.effects.filter((e) => !works(e))) {
    problems.push({
      id: effect.id,
      severity: 'warning',
      title: fmt(t.effectMissing, effectName(effect)),
      fix: pluginFix(effect.missing_sets),
    });
  }
  pass('effects', t.effects, health.effects.filter(works).map(effectName));

  if (works(health.streaming)) {
    pass('streaming', t.streaming, [t.works]);
  } else {
    problems.push({
      id: 'streaming',
      severity: 'warning',
      title: t.streamingMissing,
      fix: pluginFix(health.streaming.missing_sets),
    });
  }

  if (database.problems.length === 0) {
    const counts = [
      database.tracks_count !== null && `${loc.library.tracks}: ${database.tracks_count}`,
      database.albums_count !== null && `${loc.library.albums}: ${database.albums_count}`,
    ].filter((value) => value !== false);
    pass('database', t.database, counts.length > 0 ? counts : [t.works]);
  }

  return { problems, passed, details: healthDetails(health, loc) };
}

/** Facts for a bug report. Nothing here is a problem by itself: the integrations are optional. */
function healthDetails(health: AudioSystemHealth, loc: Translations): HealthRow[] {
  const t = loc.healthCheck;
  const { capabilities: caps } = health;
  const onOff = (on: boolean) => (on ? t.on : t.off);
  const stream = [health.sample_rate && formatHz(health.sample_rate), health.channels && `${health.channels} ch`];
  return [
    { id: 'gstreamer', label: 'GStreamer', value: health.gstreamer_version },
    { id: 'element', label: t.outputElement, value: health.output.element ?? t.unknown },
    { id: 'stream', label: t.streamFormat, value: stream.filter(Boolean).join(' · ') || t.unknown },
    { id: 'buffer', label: t.buffer, value: `${health.audio_buffer_ms} ms` },
    { id: 'block', label: t.dspBlock, value: fmt(t.frames, health.dsp_block_size) },
    {
      id: 'media',
      label: t.mediaControls,
      value: `${health.media_controls_backend} · ${onOff(health.media_controls_active)}`,
    },
    ...(caps.supports_waybar_ipc ? [{ id: 'waybar', label: 'Waybar', value: onOff(health.waybar_ipc_active) }] : []),
    ...(caps.supports_fifo_ipc ? [{ id: 'fifo', label: t.fifoControl, value: onOff(health.fifo_ipc_active) }] : []),
    {
      id: 'decoders',
      label: t.decoders,
      value: [...new Set(health.formats.flatMap((format) => format.found))].join(', ') || t.unknown,
    },
  ];
}
