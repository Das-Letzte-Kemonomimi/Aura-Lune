/**
 * Practice mode, without any React or audio: the tempo ramp over A-B loop passes, the beats the
 * metronome clicks on, and the timing of the count-in.
 *
 * All beat times are source time (positions in the file). `speed` converts them to real time:
 * at speed 0.5 two beats that are 500 ms apart in the file are heard 1000 ms apart.
 */
import type { BeatPoint } from '../types/analysis';
import type { PlaybackStatus } from '../types/playback';

/** The DSP settings practice mode changes, as `set_dsp_params` takes them. */
export interface DspSettings {
  engine: PlaybackStatus['engine'];
  pitchSemitones: number;
  tempoRatio: number;
  rateRatio: number;
}

export function dspSettingsOf(status: PlaybackStatus): DspSettings {
  return {
    engine: status.engine,
    pitchSemitones: status.pitch_semitones ?? 0,
    tempoRatio: status.tempo_ratio ?? 1,
    rateRatio: status.rate_ratio ?? 1,
  };
}

/** What practice did to the sound: how it was before, and what practice set. */
export interface PracticeDsp {
  before: DspSettings;
  applied: DspSettings;
  /** The ramp's previous step, which a status frame can still show. */
  previousTempoRatio: number;
}

/**
 * The user's own settings while practising: those playing now, with everything practice set (and
 * nobody has changed since) put back to how it was.
 */
export function withoutPractice(now: DspSettings, practice: PracticeDsp): DspSettings {
  const { before, applied, previousTempoRatio } = practice;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const practiceTempo = same(now.tempoRatio, applied.tempoRatio) || same(now.tempoRatio, previousTempoRatio);
  return {
    engine: now.engine === applied.engine ? before.engine : now.engine,
    pitchSemitones: same(now.pitchSemitones, applied.pitchSemitones) ? before.pitchSemitones : now.pitchSemitones,
    tempoRatio: practiceTempo ? before.tempoRatio : now.tempoRatio,
    rateRatio: same(now.rateRatio, applied.rateRatio) ? before.rateRatio : now.rateRatio,
  };
}

export const COUNT_IN_BARS = [0, 1, 2] as const;
export type CountInBars = (typeof COUNT_IN_BARS)[number];

export interface PracticeSettings {
  /** Tempo of the first pass, in percent of the original. */
  startPercent: number;
  /** The ramp stops here. It may be below the start, to slow down step by step. */
  targetPercent: number;
  /** Change per completed pass, in percentage points. */
  stepPercent: number;
  countInBars: CountInBars;
  countInEveryPass: boolean;
  metronome: boolean;
}

export const DEFAULT_PRACTICE_SETTINGS: PracticeSettings = {
  startPercent: 70,
  targetPercent: 100,
  stepPercent: 5,
  countInBars: 1,
  countInEveryPass: false,
  metronome: true,
};

export const PRACTICE_MIN_PERCENT = 25;
export const PRACTICE_MAX_PERCENT = 200;
export const PRACTICE_MIN_STEP = 1;
export const PRACTICE_MAX_STEP = 25;
export const BEATS_PER_BAR = 4;

/** A beat this far (source ms) behind the playhead still counts: frames arrive every 50 ms. */
const LATE_BEAT_TOLERANCE_MS = 60;

const clampInt = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

/** Reads the saved settings; anything missing or out of range falls back to a usable value. */
export function parsePracticeSettings(raw: string): PracticeSettings | undefined {
  const data = JSON.parse(raw) as Partial<Record<keyof PracticeSettings, unknown>> | null;
  if (!data || typeof data !== 'object') return undefined;
  const d = DEFAULT_PRACTICE_SETTINGS;
  return {
    startPercent: clampInt(data.startPercent, PRACTICE_MIN_PERCENT, PRACTICE_MAX_PERCENT, d.startPercent),
    targetPercent: clampInt(data.targetPercent, PRACTICE_MIN_PERCENT, PRACTICE_MAX_PERCENT, d.targetPercent),
    stepPercent: clampInt(data.stepPercent, PRACTICE_MIN_STEP, PRACTICE_MAX_STEP, d.stepPercent),
    countInBars: COUNT_IN_BARS.find((bars) => bars === data.countInBars) ?? d.countInBars,
    countInEveryPass: typeof data.countInEveryPass === 'boolean' ? data.countInEveryPass : d.countInEveryPass,
    metronome: typeof data.metronome === 'boolean' ? data.metronome : d.metronome,
  };
}

type Ramp = Pick<PracticeSettings, 'startPercent' | 'targetPercent' | 'stepPercent'>;

/** Tempo (percent) of the given pass. Pass 1 plays at the start tempo; the last step never overshoots. */
export function tempoPercentForPass({ startPercent, targetPercent, stepPercent }: Ramp, pass: number): number {
  const change = Math.max(0, pass - 1) * stepPercent;
  return targetPercent >= startPercent
    ? Math.min(targetPercent, startPercent + change)
    : Math.max(targetPercent, startPercent - change);
}

/** The first pass that plays at the target tempo. */
export function passesToTarget({ startPercent, targetPercent, stepPercent }: Ramp): number {
  return Math.ceil(Math.abs(targetPercent - startPercent) / Math.max(1, stepPercent)) + 1;
}

/** An evenly spaced grid from `anchorMs`, for a track with a known BPM but no analysed beats. */
export function syntheticBeats(bpm: number, anchorMs: number, endMs: number): BeatPoint[] {
  if (!(bpm > 0) || endMs <= anchorMs) return [];
  const period = 60_000 / bpm;
  const beats: BeatPoint[] = [];
  for (let i = 0; anchorMs + i * period < endMs; i++) {
    const beatInBar = i % BEATS_PER_BAR;
    beats.push({
      time_ms: Math.round(anchorMs + i * period),
      beat_number: beatInBar + 1,
      is_downbeat: beatInBar === 0,
    });
  }
  return beats;
}

/** Index of the first beat at or after `timeMs` (`beats` is sorted). */
function firstBeatFrom(beats: readonly BeatPoint[], timeMs: number): number {
  let low = 0;
  let high = beats.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (beats[mid].time_ms < timeMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

export interface Click {
  beatMs: number;
  /** Real milliseconds from now. */
  delayMs: number;
  accent: boolean;
}

export interface ClickWindow {
  positionMs: number;
  speed: number;
  /** How far ahead (real ms) clicks are handed to the audio clock. */
  lookaheadMs: number;
  loopStartMs: number;
  loopEndMs: number;
  /** Beat time of the last click already scheduled, or `null` after a jump. */
  scheduledUntilMs: number | null;
}

/** The metronome clicks to schedule now: beats of this loop pass that are due and not yet scheduled. */
export function dueClicks(beats: readonly BeatPoint[], window: ClickWindow): Click[] {
  const { positionMs, speed, lookaheadMs, loopStartMs, loopEndMs, scheduledUntilMs } = window;
  if (!(speed > 0)) return [];
  const from = Math.max(
    loopStartMs - LATE_BEAT_TOLERANCE_MS,
    positionMs - LATE_BEAT_TOLERANCE_MS,
    scheduledUntilMs === null ? 0 : scheduledUntilMs + 1,
  );
  const until = Math.min(loopEndMs, positionMs + lookaheadMs * speed);
  const clicks: Click[] = [];
  for (let i = firstBeatFrom(beats, from); i < beats.length && beats[i].time_ms < until; i++) {
    clicks.push({
      beatMs: beats[i].time_ms,
      delayMs: Math.max(0, (beats[i].time_ms - positionMs) / speed),
      accent: beats[i].is_downbeat,
    });
  }
  return clicks;
}

export interface CountInPlan {
  clicks: { delayMs: number; accent: boolean }[];
  /** When playback has to start so the song's first beat continues the count. */
  resumeAfterMs: number;
}

/**
 * A count-in of `bars` bars at the speed the loop is about to play. When point A lies between two
 * beats, playback starts early by that gap, so the first beat of the song lands on the next count.
 */
export function planCountIn(
  beats: readonly BeatPoint[],
  bpm: number,
  speed: number,
  bars: number,
  loopStartMs: number,
): CountInPlan {
  if (!(bpm > 0) || !(speed > 0) || bars <= 0) return { clicks: [], resumeAfterMs: 0 };
  const interval = 60_000 / (bpm * speed);
  const count = bars * BEATS_PER_BAR;
  const clicks = Array.from({ length: count }, (_, i) => ({
    delayMs: i * interval,
    accent: i % BEATS_PER_BAR === 0,
  }));
  const first = beats[firstBeatFrom(beats, loopStartMs)];
  const gap = first ? (first.time_ms - loopStartMs) / speed : 0;
  // A gap longer than one beat means the grid has a hole here: start on the count instead.
  const lead = gap < interval ? gap : 0;
  return { clicks, resumeAfterMs: count * interval - lead };
}
