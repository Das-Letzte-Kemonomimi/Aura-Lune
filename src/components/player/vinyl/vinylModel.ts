/**
 * Geometry of the vinyl stage (a record and its tonearm), without React.
 *
 * Everything is laid out in stage units: the stage is a `STAGE_W` × `STAGE_H` square, so a value converts to
 * a CSS percentage of the stage with `x / STAGE_W` or `y / STAGE_H`. The record sits on its platter dish in
 * the lower left and the tonearm pivots at the top right. The tonearm SVG uses the same units as its
 * viewBox, so the angles below land the stylus on the right groove at any rendered size.
 */

/** 33⅓ and 45 RPM share one 12″ record; they differ in speed and in where the stylus rides. */
export type VinylRpm = 33 | 45;

export const STAGE_W = 100;
export const STAGE_H = 100;

/** Tonearm pivot (top right) and the distance from the pivot to the stylus tip. */
export const PIVOT = { x: 94, y: 15 } as const;
export const ARM_LENGTH = 60;
/** Arm rest: where the stylus sits when the arm is parked (pointing straight down). */
export const ARM_REST = { x: PIVOT.x, y: PIVOT.y + ARM_LENGTH } as const;

export interface Point {
  x: number;
  y: number;
}

export interface RecordGeometry {
  diameter: number;
  center: Point;
  /** Label diameter as a fraction of the record diameter. */
  labelRatio: number;
  /** Spindle hole diameter as a fraction of the record diameter. */
  holeRatio: number;
}

export const RECORD: RecordGeometry = {
  diameter: 84,
  center: { x: 46, y: 54 },
  labelRatio: 0.44,
  holeRatio: 0.03,
};

/** Width of the platter dish rim around the record. */
export const DISH_RIM = 3;

/** Where the stylus rides, as fractions of the record radius. */
export interface Grooves {
  /** Lead-in groove, where the stylus lands. */
  leadInRatio: number;
  /** Run-out groove at the end of the side (just outside the label). */
  runOutRatio: number;
}

/** At 45 RPM the arm sits a little closer to the label than at 33⅓. */
export const GROOVES: Record<VinylRpm, Grooves> = {
  33: { leadInRatio: 0.95, runOutRatio: 0.5 },
  45: { leadInRatio: 0.88, runOutRatio: 0.47 },
};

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
  rpm: VinylRpm;
  /** Track progress, 0..1 (clamped). */
  progress: number;
}

/** Tonearm angle: parked when paused, otherwise tracking from the lead-in groove to the run-out groove. */
export function tonearmAngle({ playing, rpm, progress }: TonearmInput): number {
  if (!playing) return 0;
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const { leadInRatio, runOutRatio } = GROOVES[rpm];
  const ratio = leadInRatio + (runOutRatio - leadInRatio) * p;
  return armAngleForRadius((ratio * RECORD.diameter) / 2, RECORD.center);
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
