/**
 * Geometry of the "sleeve + record" vinyl stage, without React.
 *
 * Everything is laid out in stage units: the stage is `STAGE_W` × `STAGE_H` (8:5), so a value converts to a
 * CSS percentage of the stage with `x / STAGE_W` or `y / STAGE_H`. The tonearm SVG uses the same units as
 * its viewBox, so the angles below land the stylus on the right groove at any rendered size.
 */

export type VinylRpm = 33 | 45;
/** 33⅓ RPM plays a 12″ LP, 45 RPM a 7″ single. */
export type VinylFormat = 'lp' | 'single';

export const STAGE_W = 160;
export const STAGE_H = 100;

/** The square album sleeve, at the left of the stage. */
export const SLEEVE = { x: 4, y: 8, size: 84 } as const;
export const SLEEVE_RIGHT = SLEEVE.x + SLEEVE.size;
const SLEEVE_CENTER_Y = SLEEVE.y + SLEEVE.size / 2;
/** While playing, the whole label clears the sleeve edge by this much. */
export const LABEL_CLEARANCE = 2.5;

/** Tonearm pivot (top right) and the distance from the pivot to the stylus tip. */
export const PIVOT = { x: 150, y: 16 } as const;
export const ARM_LENGTH = 52;
/** Arm rest: where the stylus sits when the arm is parked (pointing straight down). */
export const ARM_REST = { x: PIVOT.x, y: PIVOT.y + ARM_LENGTH } as const;

export interface Point {
  x: number;
  y: number;
}

export interface RecordGeometry {
  format: VinylFormat;
  diameter: number;
  /** Centre while paused: the record rests in the sleeve and only its edge peeks out. */
  centerIn: Point;
  /** Centre while playing: the record has slid out of the sleeve. */
  centerOut: Point;
  /** Label diameter as a fraction of the record diameter. */
  labelRatio: number;
  /** Spindle hole diameter as a fraction of the record diameter (a 7″ single has the large hole). */
  holeRatio: number;
  /** Radius where the stylus lands (lead-in groove), as a fraction of the record radius. */
  leadInRatio: number;
  /** Radius of the run-out groove at the end of the side, as a fraction of the record radius. */
  runOutRatio: number;
}

interface FormatSpec {
  /** Diameter relative to the sleeve side. */
  sizeRatio: number;
  /** Share of the diameter peeking out of the sleeve while paused. */
  peekIn: number;
  labelRatio: number;
  holeRatio: number;
  leadInRatio: number;
  runOutRatio: number;
}

const FORMATS: Record<VinylFormat, FormatSpec> = {
  lp: { sizeRatio: 0.94, peekIn: 0.08, labelRatio: 0.36, holeRatio: 0.03, leadInRatio: 0.95, runOutRatio: 0.45 },
  single: { sizeRatio: 0.58, peekIn: 0.08, labelRatio: 0.48, holeRatio: 0.16, leadInRatio: 0.93, runOutRatio: 0.56 },
};

export function formatForRpm(rpm: VinylRpm): VinylFormat {
  return rpm === 45 ? 'single' : 'lp';
}

export function recordGeometry(format: VinylFormat): RecordGeometry {
  const spec = FORMATS[format];
  const diameter = SLEEVE.size * spec.sizeRatio;
  const labelRadius = (diameter * spec.labelRatio) / 2;
  return {
    format,
    diameter,
    centerIn: { x: SLEEVE_RIGHT + spec.peekIn * diameter - diameter / 2, y: SLEEVE_CENTER_Y },
    // Out far enough that the whole label (the cover) shows beside the sleeve.
    centerOut: { x: SLEEVE_RIGHT + labelRadius + LABEL_CLEARANCE, y: SLEEVE_CENTER_Y },
    labelRatio: spec.labelRatio,
    holeRatio: spec.holeRatio,
    leadInRatio: spec.leadInRatio,
    runOutRatio: spec.runOutRatio,
  };
}

/**
 * Clockwise arm rotation (degrees, 0 = parked, pointing straight down) that puts the stylus at `radius`
 * from `center`. Solves |pivot + L·u(θ) − center| = radius with u(θ) = (−sin θ, cos θ), the direction of a
 * downward arm after a clockwise CSS `rotate(θ)`. Returns the smallest swing; 0 when out of reach.
 */
export function armAngleForRadius(radius: number, center: Point, pivot: Point = PIVOT, length = ARM_LENGTH): number {
  const vx = pivot.x - center.x;
  const vy = pivot.y - center.y;
  const dist = Math.hypot(vx, vy);
  if (dist === 0) return 0;
  const cosPhi = (radius * radius - dist * dist - length * length) / (2 * length * dist);
  if (cosPhi < -1 || cosPhi > 1) return 0;
  // −vx·sin θ + vy·cos θ = dist·cos(θ + β), with β = atan2(vx, vy).
  const beta = Math.atan2(vx, vy);
  const phi = Math.acos(cosPhi);
  const candidates = [phi - beta, -phi - beta].map((rad) => {
    const deg = (rad * 180) / Math.PI;
    return ((deg % 360) + 360) % 360;
  });
  return Math.min(...candidates);
}

/** Where the stylus tip is for an arm rotated by `angleDeg`. */
export function stylusPoint(angleDeg: number, pivot: Point = PIVOT, length = ARM_LENGTH): Point {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: pivot.x - length * Math.sin(rad), y: pivot.y + length * Math.cos(rad) };
}

export interface TonearmInput {
  playing: boolean;
  /** Track progress, 0..1 (clamped). */
  progress: number;
  format: VinylFormat;
}

/** Tonearm angle: parked when paused, otherwise tracking from the lead-in groove to the run-out groove. */
export function tonearmAngle({ playing, progress, format }: TonearmInput): number {
  if (!playing) return 0;
  const geo = recordGeometry(format);
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const ratio = geo.leadInRatio + (geo.runOutRatio - geo.leadInRatio) * p;
  return armAngleForRadius((ratio * geo.diameter) / 2, geo.centerOut);
}

/** Nominal platter speed in degrees per second: 33⅓ RPM = 200°/s, 45 RPM = 270°/s. */
export function platterDegPerSec(rpm: VinylRpm): number {
  return rpm === 45 ? 270 : 200;
}

/** RPM readout: the effective speed (DSP tempo × rate) while playing, the nominal speed when paused. */
export function rpmReadout(rpm: VinylRpm, speed: number, playing: boolean): string {
  if (!playing) return rpm === 33 ? '33⅓ RPM' : '45 RPM';
  const nominal = rpm === 33 ? 100 / 3 : 45;
  return `${(nominal * speed).toFixed(1)} RPM`;
}

/** A stage rectangle as CSS percentages for `left/top/width/height`. */
export function stageBox(x: number, y: number, w: number, h: number): { left: string; top: string; width: string; height: string } {
  const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;
  return { left: pct(x, STAGE_W), top: pct(y, STAGE_H), width: pct(w, STAGE_W), height: pct(h, STAGE_H) };
}
