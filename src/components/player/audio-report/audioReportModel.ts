import type { Translations } from '../../../i18n';
import type { AudioFileReport, ReportSpectrogramData, SpectralCutoff, TimedLevel } from '../../../types/audioReport';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { formatDuration, formatTimeMs } from '../../../utils/timeFormat';

type Texts = Translations['audioReport'];
type InfoKey = keyof Texts['info'];

/** One line of the report. */
export interface ReportRow {
  label: string;
  value: string;
  /** Smaller second line, such as when a peak happens. */
  detail?: string;
  /** Explanation behind the info button. */
  info?: string;
  /** The value points to a problem (clipping, a peak above full scale). */
  warn?: boolean;
}

export interface ReportGroup {
  title: string;
  rows: ReportRow[];
}

/** Shown for a value the file does not have, such as the level of silence. */
const NO_VALUE = '–';
/** Silent gaps listed one by one. */
const LISTED_GAPS = 3;

/** `1:52.2`: moments in a track, to a tenth of a second. */
export function formatMoment(ms: number): string {
  return formatTimeMs(ms).slice(0, -2);
}

/** A number with its unit. `signed` marks gains, where a plus matters. */
export function formatLevel(value: number | null, unit: string, { digits = 2, signed = false } = {}): string {
  if (value === null) return NO_VALUE;
  const text = value.toFixed(digits);
  // `-0.00` is zero.
  const plain = Number(text) === 0 ? (0).toFixed(digits) : text;
  const sign = signed && Number(text) > 0 ? '+' : '';
  return `${sign}${plain}${unit && ` ${unit}`}`;
}

export function formatHz(hz: number): string {
  if (hz < 1000) return `${Math.round(hz)} Hz`;
  return `${Number((hz / 1000).toFixed(2))} kHz`;
}

function formatCutoff(cutoff: SpectralCutoff | null, t: Texts): string {
  if (!cutoff) return NO_VALUE;
  return cutoff.kind === 'full_band' ? t.fullBand : formatHz(cutoff.hz);
}

function formatChannels(count: number, t: Texts): string {
  if (count === 1) return t.mono;
  return count === 2 ? t.stereo : String(count);
}

function formatBalance(db: number | null, t: Texts): string {
  if (db === null) return NO_VALUE;
  const text = Math.abs(db).toFixed(2);
  if (Number(text) === 0) return t.balanceCentred;
  return fmt(db > 0 ? t.balanceLeft : t.balanceRight, text);
}

const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

/** All groups of values, in reading order. */
export function buildReportGroups({ file, measurements: m, gain }: AudioFileReport, t: Texts) {
  const row = (label: string, value: string, info?: InfoKey, extra?: Partial<ReportRow>): ReportRow => ({
    label,
    value,
    info: info && t.info[info],
    ...extra,
  });
  const timed = (label: string, value: TimedLevel | null, unit: string, info?: InfoKey, warn = false) =>
    row(label, formatLevel(value?.level ?? null, unit), info, {
      detail: value ? fmt(t.atTime, formatMoment(value.at_ms)) : undefined,
      warn,
    });
  const above = (value: number | null, limit: number) => value !== null && value > limit;
  const { clipping, silence, loudness, stereo, tone } = m;

  const fileGroup: ReportGroup = {
    title: t.groupFile,
    rows: [
      row(t.sampleRate, formatHz(m.sample_rate)),
      row(t.nyquist, formatHz(m.sample_rate / 2), 'nyquist'),
      row(t.cutoff, formatCutoff(m.cutoff, t), 'cutoff'),
      ...(file.bit_depth ? [row(t.bitDepth, `${file.bit_depth} bit`)] : []),
      ...(m.decoded_format
        ? [row(t.decodedFormat, fmt(m.decoded_format.is_float ? t.floatFormat : t.intFormat, m.decoded_format.bits))]
        : []),
      row(t.bitrate, file.bitrate_kbps ? `${file.bitrate_kbps} kbps` : NO_VALUE),
      row(t.channels, formatChannels(m.channels, t)),
      row(t.duration, formatDuration(file.duration_ms)),
      row(t.size, formatBytes(file.size_bytes)),
      row(t.samples, m.frames.toLocaleString('en-US').replaceAll(',', '\u00a0')),
    ],
  };
  const levelGroup: ReportGroup = {
    title: t.groupLevels,
    rows: [
      timed(t.peak, m.peak, 'dBFS'),
      timed(t.truePeak, m.true_peak, 'dBTP', 'truePeak', above(m.true_peak?.level ?? null, 0)),
      row(t.rms, formatLevel(m.rms_db, 'dBFS'), 'rms'),
      row(t.dynamicRange, m.dynamic_range === null ? NO_VALUE : `DR ${m.dynamic_range}`, 'dynamicRange'),
      row(t.dcOffset, formatLevel(m.dc_offset_percent, '%', { digits: 3 }), 'dcOffset'),
      row(t.clipping, clipping.events > 0 ? String(clipping.events) : t.none, 'clipping', {
        warn: clipping.events > 0,
        detail:
          clipping.events > 0
            ? fmt(
                t.clippingDetail,
                clipping.samples,
                formatMoment(clipping.first_at_ms ?? 0),
                formatMoment(clipping.longest_at_ms ?? 0),
              )
            : undefined,
      }),
    ],
  };
  const loudnessGroup: ReportGroup = {
    title: t.groupLoudness,
    rows: [
      row(t.integrated, formatLevel(loudness.integrated_lufs, 'LUFS'), 'integrated'),
      row(t.range, formatLevel(loudness.range_lu, 'LU'), 'range'),
      row(t.plr, formatLevel(gain.plr_db, 'dB'), 'plr'),
      timed(t.maxMomentary, loudness.max_momentary, 'LUFS', 'maxMomentary'),
      timed(t.maxShortTerm, loudness.max_short_term, 'LUFS', 'maxShortTerm'),
    ],
  };
  const hasTag = gain.tag_gain_db !== null;
  const gainGroup: ReportGroup = {
    title: t.groupGain,
    rows: [
      row(t.suggestedGain, formatLevel(gain.suggested_gain_db, 'dB', { signed: true }), 'suggestedGain'),
      row(t.afterSuggested, formatLevel(gain.after_suggested_dbtp, 'dBTP'), undefined, {
        warn: above(gain.after_suggested_dbtp, 0),
      }),
      row(t.tagGain, hasTag ? formatLevel(gain.tag_gain_db, 'dB', { signed: true }) : t.noTag),
      ...(hasTag
        ? [row(t.afterTag, formatLevel(gain.after_tag_dbtp, 'dBTP'), undefined, { warn: above(gain.after_tag_dbtp, 0) })]
        : []),
      row(t.headroom, formatLevel(gain.headroom_db, 'dB', { signed: true }), 'headroom'),
    ],
  };
  const stereoGroup: ReportGroup | null = stereo && {
    title: t.groupStereo,
    rows: [
      row(t.correlation, formatLevel(stereo.correlation, ''), 'correlation'),
      row(t.balance, formatBalance(stereo.balance_db, t)),
      row(t.sideMid, formatLevel(stereo.side_mid_db, 'dB'), 'sideMid'),
    ],
  };
  const toneGroup: ReportGroup = {
    title: t.groupTone,
    rows: [
      row(t.bass, formatLevel(tone.bass_db, 'dB'), 'bands'),
      row(t.mid, formatLevel(tone.mid_db, 'dB')),
      row(t.treble, formatLevel(tone.treble_db, 'dB')),
      row(t.subsonic, formatLevel(tone.subsonic_db, 'dB'), 'subsonic'),
    ],
  };
  const listed = silence.gaps.slice(0, LISTED_GAPS).map((g) => `${formatMoment(g.start_ms)} – ${formatMoment(g.end_ms)}`);
  if (silence.gaps.length > LISTED_GAPS) listed.push(fmt(t.moreGaps, silence.gaps.length - LISTED_GAPS));
  const silenceGroup: ReportGroup = {
    title: t.groupSilence,
    rows: [
      row(t.leading, formatSeconds(silence.leading_ms)),
      row(t.trailing, formatSeconds(silence.trailing_ms)),
      row(t.gaps, listed.length > 0 ? String(silence.gaps.length) : t.none, undefined, {
        detail: listed.length > 0 ? listed.join(', ') : undefined,
      }),
    ],
  };
  return { fileGroup, levelGroup, loudnessGroup, gainGroup, stereoGroup, toneGroup, silenceGroup };
}

/** Names of the channels: left and right for stereo, numbers otherwise. */
export function channelName(index: number, count: number, t: Texts): string {
  if (count !== 2) return String(index + 1);
  return index === 0 ? t.left : t.right;
}

/** The bytes of a spectrogram plane. */
export function decodePlane(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** RGBA pixels of a plane, highest frequency on top, coloured by `lut` (256 × RGB). */
export function paintPlane(pixels: Uint8ClampedArray, plane: Uint8Array, columns: number, rows: number, lut: Uint8Array | Uint8ClampedArray) {
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < rows; row++) {
      const color = plane[column * rows + row] * 3;
      const at = ((rows - 1 - row) * columns + column) * 4;
      pixels[at] = lut[color];
      pixels[at + 1] = lut[color + 1];
      pixels[at + 2] = lut[color + 2];
      pixels[at + 3] = 255;
    }
  }
}

export interface AxisTick {
  label: string;
  /** Place along the axis, 0–1 from the start (or the bottom). */
  at: number;
}

const FREQUENCY_TICKS = [50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 40_000, 80_000];

export function frequencyTicks({ min_hz, max_hz }: ReportSpectrogramData): AxisTick[] {
  const span = Math.log(max_hz / min_hz);
  return FREQUENCY_TICKS.filter((hz) => hz > min_hz && hz < max_hz).map((hz) => ({
    label: hz < 1000 ? String(hz) : `${hz / 1000}k`,
    at: Math.log(hz / min_hz) / span,
  }));
}

const TIME_STEPS_S = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600];
const MAX_TIME_TICKS = 8;

export function timeTicks(durationMs: number): AxisTick[] {
  const seconds = durationMs / 1000;
  if (seconds <= 0) return [];
  const step = TIME_STEPS_S.find((s) => seconds / s <= MAX_TIME_TICKS) ?? Math.ceil(seconds / MAX_TIME_TICKS);
  const ticks: AxisTick[] = [{ label: '0:00', at: 0 }];
  // A label right at the end would stick out of the picture.
  for (let s = step; s < seconds * 0.97; s += step) ticks.push({ label: formatDuration(s * 1000), at: s / seconds });
  return ticks;
}

/** Time, frequency and level at a point of the picture (`x`, `y` from 0 to 1, `y` from the top). */
export function readPoint(data: ReportSpectrogramData, plane: Uint8Array, x: number, y: number): string {
  const column = Math.min(data.columns - 1, Math.max(0, Math.floor(x * data.columns)));
  const row = Math.min(data.rows - 1, Math.max(0, Math.floor((1 - y) * data.rows)));
  const hz = data.min_hz * (data.max_hz / data.min_hz) ** ((row + 0.5) / data.rows);
  const db = data.floor_db * (1 - plane[column * data.rows + row] / 255);
  return `${formatMoment(column * data.column_ms)} · ${formatHz(hz)} · ${formatLevel(db, 'dB', { digits: 0 })}`;
}
