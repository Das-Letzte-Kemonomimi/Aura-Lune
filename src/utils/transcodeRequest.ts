import type { PlaybackStatus, TrackRecord } from '../types/player';
import { basenameOf, stripFileScheme } from './exportPaths';
import { parseTimeToMs } from './timeFormat';

export type TranscodeFormat = 'Opus' | 'Flac' | 'Wav';

/** Serde shape of `domain::transcode::ExportFormat` (externally tagged enum). */
export type ExportFormat = { Wav: null } | { Opus: { bitrate_kbps: number } } | { Flac: { compression_level: number } };

/** A section of the source; no `endMs` means up to its end. */
export interface ExportRange {
  startMs: number;
  endMs: number | null;
}

/** Active effects to render into the export (serde shape of `domain::transcode::DspExportSettings`). */
export interface ExportDspSettings {
  pitch_semitones: number;
  tempo_ratio: number;
  rate_ratio: number;
  engine: string;
  reverb_level: number;
  eq_bands: PlaybackStatus['equalizer_bands'] | null;
}

/** Everything about an export except where it goes. */
export interface ExportRequest {
  inputPath: string;
  format: TranscodeFormat;
  bitrate: number;
  dspSettings: ExportDspSettings | null;
  range: ExportRange | null;
  /** The track that played when the export was requested. */
  source: TrackRecord | null;
}

/**
 * What is at an output path (`commands::export::ExportTarget`). A `protected` file belongs to the
 * library or is the source, and is never replaced. `free_path` is null for a file picked in the
 * Flatpak version, where only that name can be used.
 */
export type ExportTarget = { status: 'free' } | { status: 'exists' | 'protected'; free_path: string | null };

/** An export whose output path is taken. */
export interface ExportConflict {
  request: ExportRequest;
  path: string;
  /** A name next to `path` that no file has; null if only `path` can be used. */
  freePath: string | null;
  replaceable: boolean;
}

export function exportFormatOf(format: TranscodeFormat, bitrateKbps: number): ExportFormat {
  if (format === 'Opus') return { Opus: { bitrate_kbps: bitrateKbps } };
  if (format === 'Flac') return { Flac: { compression_level: 5 } };
  return { Wav: null };
}

/** The typed range; an empty or unreadable field falls back to the loop point. */
export function resolveExportRange(
  typedA: string,
  typedB: string,
  loopPointA: number | null,
  loopPointB: number | null,
): ExportRange {
  return {
    startMs: parseTimeToMs(typedA) ?? loopPointA ?? 0,
    endMs: parseTimeToMs(typedB) ?? loopPointB,
  };
}

/**
 * The export file next to `source`: its name with the range, if there is one, and the new extension.
 * Where that is the source itself it gets `_converted`, as in `defaultExportPath`.
 */
export function rangeExportPath(source: string, format: string, range: ExportRange | null): string {
  const clean = stripFileScheme(source);
  const lastDot = clean.lastIndexOf('.');
  const base = (lastDot > 0 ? clean.substring(0, lastDot) : clean).replace(/_loop_\d+-(?:\d+|end)$/i, '');
  const suffix = range ? `_loop_${range.startMs}-${range.endMs ?? 'end'}` : '';
  const ext = format.toLowerCase();
  const target = `${base}${suffix}.${ext}`;
  return target === clean ? `${base}${suffix}_converted.${ext}` : target;
}

/** Stands in for an exported file that the library could not read. */
export function placeholderTrack({
  path,
  format,
  source,
  range,
  speed,
}: {
  path: string;
  format: TranscodeFormat;
  source: TrackRecord | null;
  range: ExportRange | null;
  /** DSP tempo × rate: the range is in source time, and they stretch the exported file. */
  speed: number;
}): TrackRecord {
  const fileName = basenameOf(path);
  const lastDot = fileName.lastIndexOf('.');
  const sourceMs = range?.endMs ? range.endMs - range.startMs : source?.duration_ms || 180000;
  return {
    id: Date.now(),
    path,
    title: lastDot > 0 ? fileName.substring(0, lastDot) : fileName,
    artist: source?.artist || 'Auralune Render',
    album_artist: source?.album_artist || null,
    album_id: null,
    disc_no: 1,
    track_no: 1,
    duration_ms: speed > 0 ? Math.round(sourceMs / speed) : sourceMs,
    format: format.toLowerCase(),
    sample_rate: 44100,
    channels: 2,
    bit_depth: 16,
    file_size: 0,
    modified_time: Date.now(),
    is_favorite: false,
    play_count: 0,
    last_played_at: null,
    total_play_time_ms: 0,
  };
}
