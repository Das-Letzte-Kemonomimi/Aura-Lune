/** Pure VU meter maths (no canvas): needle position of an RMS level, ballistics, dB scale. */
import { smoothTo, fallPerSec } from '../../utils/smoothing';

export type VuTheme = 'amber' | 'sakura' | 'cyber';

export interface VuColors {
  housing: string;
  faceBg: string;
  faceGrad: string;
  bezel: string;
  textDark: string;
  needle: string;
  needleCap: string;
  redZone: string;
  accent: string;
}

/** Meter backlight themes. */
export const VU_THEMES: Record<VuTheme, VuColors> = {
  amber: {
    housing: '#2d1b06',
    faceBg: '#fef3c7',
    faceGrad: '#fde68a',
    bezel: '#78350f',
    textDark: '#451a03',
    needle: '#b91c1c',
    needleCap: '#7f1d1d',
    redZone: '#dc2626',
    accent: '#d97706',
  },
  sakura: {
    housing: '#2b091f',
    faceBg: '#fce7f3',
    faceGrad: '#fbcfe8',
    bezel: '#831843',
    textDark: '#500724',
    needle: '#e11d48',
    needleCap: '#881337',
    redZone: '#e11d48',
    accent: '#db2777',
  },
  cyber: {
    housing: '#04222a',
    faceBg: '#cffafe',
    faceGrad: '#a5f3fc',
    bezel: '#155e75',
    textDark: '#083344',
    needle: '#0284c7',
    needleCap: '#0369a1',
    redZone: '#ef4444',
    accent: '#0891b2',
  },
};

/** The dial's scale: where (0..1 along the arc) each dB mark is printed. */
export const VU_MARKS: readonly { at: number; db: number }[] = [
  { at: 0, db: -20 },
  { at: 0.26, db: -10 },
  { at: 0.44, db: -7 },
  { at: 0.6, db: -5 },
  { at: 0.72, db: -3 },
  { at: 0.8, db: 0 },
  { at: 0.9, db: 1 },
  { at: 1, db: 3 },
];
/** The red zone begins at 0 VU. */
export const VU_RED_FROM = 0.8;
/** The end stop, a little beyond the last mark. */
const SCALE = [...VU_MARKS, { at: 1.05, db: 3.8 }];

/** Reads a position or a level off the scale, straight between the marks and never past its ends. */
function convert(value: number, from: 'at' | 'db', to: 'at' | 'db'): number {
  const next = SCALE.findIndex((mark) => value <= mark[from]);
  if (next === 0) return SCALE[0][to];
  if (next < 0) return SCALE[SCALE.length - 1][to];
  const low = SCALE[next - 1];
  const high = SCALE[next];
  return low[to] + ((value - low[from]) / (high[from] - low[from])) * (high[to] - low[to]);
}

const signed = (text: string, value: number) => (value > 0 ? `+${text}` : text);

/** Printed name of a mark, e.g. `+3`. */
export const markLabel = (db: number): string => signed(String(db), db);

/** Digital dB readout for a needle deflection of 0..1.05. */
export function calcDb(deflection: number): string {
  if (deflection <= 0.01) return '-∞ dB';
  const db = convert(deflection, 'at', 'db');
  return `${signed(db.toFixed(1), db)} dB`;
}

/**
 * RMS level (dBFS) shown as 0 VU. Loud modern masters average about this much, so the needle works
 * around the top of its scale; a broadcast alignment of -18 dBFS would pin it there.
 */
export const VU_REFERENCE_DBFS = -12;

/** Needle deflection (0..1.05) for an RMS amplitude heard at the linear gain `volume`. */
export function vuDeflection(rms: number, volume: number): number {
  const vu = 20 * Math.log10(rms * volume) - VU_REFERENCE_DBFS;
  return Number.isNaN(vu) ? 0 : convert(vu, 'db', 'at');
}

/** The needle covers 99 % of a step in 300 ms, up and down (IEC 60268-17). */
const VU_TAU = 0.3 / Math.log(100);
/** Peak indicator decay (formerly 0.015 per 60 Hz frame). */
export const VU_PEAK_FALL_PER_SEC = fallPerSec(0.015);
/** Peak threshold that lights the PEAK LED. */
export const VU_PEAK_LED_THRESHOLD = 0.84;

export interface VuChannelState {
  level: number;
  peak: number;
}

export function stepVuChannel(state: VuChannelState, raw: number, dtSec: number): VuChannelState {
  const level = smoothTo(state.level, raw, dtSec, VU_TAU);
  const peak = level > state.peak ? level : Math.max(0, state.peak - VU_PEAK_FALL_PER_SEC * dtSec);
  return { level, peak };
}

/** The meter is settled (nothing moves), so the drawing loop can sleep. */
export function isVuSettled(state: VuChannelState, isPlaying: boolean): boolean {
  return !isPlaying && state.level < 0.001 && state.peak < 0.001;
}
