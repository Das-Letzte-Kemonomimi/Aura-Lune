/** Pure geometry and scaling helpers shared by the SVG charts. */

export function maxOf(values: readonly number[]): number {
  return values.reduce((max, v) => (v > max ? v : max), 0);
}

/** Each value as a `0..1` fraction of the largest one; all zeros when nothing is positive. */
export function normalize(values: readonly number[]): number[] {
  const max = maxOf(values);
  return values.map((v) => (max > 0 && v > 0 ? v / max : 0));
}

/** A heat level `0..levels`: 0 only for an empty cell, otherwise at least 1. */
export function intensityLevel(value: number, max: number, levels = 4): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(levels, Math.max(1, Math.ceil((value / max) * levels)));
}

/** Point on a circle; angles are in degrees, 0 at 12 o'clock and increasing clockwise. */
export function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The SVG path of a ring segment between two radii and two angles (a full ring is clamped just below 360°). */
export function ringSegmentPath(
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  startDeg: number,
  endDeg: number,
): string {
  const end = Math.min(endDeg, startDeg + 359.99);
  const largeArc = end - startDeg > 180 ? 1 : 0;
  const outerStart = polarToCartesian(cx, cy, outerRadius, startDeg);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, end);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, end);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startDeg);
  return [
    `M ${round(outerStart.x)} ${round(outerStart.y)}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${round(outerEnd.x)} ${round(outerEnd.y)}`,
    `L ${round(innerEnd.x)} ${round(innerEnd.y)}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${round(innerStart.x)} ${round(innerStart.y)}`,
    'Z',
  ].join(' ');
}

export interface Slice {
  index: number;
  value: number;
  fraction: number;
  startDeg: number;
  endDeg: number;
}

/** Consecutive slices around a circle, one per positive value; zero values are skipped. */
export function sliceAngles(values: readonly number[]): Slice[] {
  const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
  if (total <= 0) return [];
  let angle = 0;
  const slices: Slice[] = [];
  values.forEach((value, index) => {
    if (value <= 0) return;
    const fraction = value / total;
    slices.push({ index, value, fraction, startDeg: angle, endDeg: angle + fraction * 360 });
    angle += fraction * 360;
  });
  return slices;
}

export interface SparklineGeometry {
  /** `x,y` pairs for a polyline. */
  points: string;
  /** A closed path under the line, for a soft fill. */
  area: string;
  coords: { x: number; y: number }[];
}

/** Maps a series to a line inside `width` x `height`; the Y axis starts at zero. */
export function sparklineGeometry(values: readonly number[], width: number, height: number, pad = 2): SparklineGeometry {
  const max = maxOf(values);
  const innerW = Math.max(0, width - pad * 2);
  const innerH = Math.max(0, height - pad * 2);
  const coords = values.map((v, i) => ({
    x: round(pad + (values.length > 1 ? (i / (values.length - 1)) * innerW : innerW / 2)),
    y: round(pad + innerH - (max > 0 ? (Math.max(0, v) / max) * innerH : 0)),
  }));
  const points = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const baseline = round(pad + innerH);
  const area =
    coords.length === 0
      ? ''
      : `M ${coords[0].x} ${baseline} ${coords.map((c) => `L ${c.x} ${c.y}`).join(' ')} L ${coords[coords.length - 1].x} ${baseline} Z`;
  return { points, area, coords };
}

export interface CalendarCell {
  date: string;
  /** Week column, 0-based. */
  col: number;
  /** Weekday row, Monday = 0. */
  row: number;
}

const DAY_MS = 86_400_000;

function parseDate(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatDate(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

/** Weekday of a `YYYY-MM-DD` date, Monday = 0. */
export function weekdayOf(date: string): number {
  return (new Date(parseDate(date)).getUTCDay() + 6) % 7;
}

/** Every day from `start` to `end` (inclusive) laid out in Monday-first week columns. */
export function calendarCells(start: string, end: string): CalendarCell[] {
  const first = parseDate(start);
  const last = parseDate(end);
  if (Number.isNaN(first) || Number.isNaN(last) || last < first) return [];
  const offset = weekdayOf(start);
  const cells: CalendarCell[] = [];
  for (let ms = first, i = 0; ms <= last; ms += DAY_MS, i++) {
    cells.push({ date: formatDate(ms), col: Math.floor((i + offset) / 7), row: (i + offset) % 7 });
  }
  return cells;
}

export interface CamelotPosition {
  /** 1-12, the hour on the wheel. */
  number: number;
  /** `A` = minor (inner ring), `B` = major (outer ring). */
  letter: 'A' | 'B';
}

/** Parses Camelot notation such as `8B` or `12A`; `null` for anything else. */
export function parseCamelot(key: string): CamelotPosition | null {
  const match = /^(1[0-2]|[1-9])([AB])$/i.exec(key.trim());
  if (!match) return null;
  return { number: Number(match[1]), letter: match[2].toUpperCase() as 'A' | 'B' };
}

export interface Share {
  label: string;
  value: number;
}

export interface CollapsedShares {
  items: Share[];
  /** The last item is the merged remainder, not an entry of the input. */
  hasOther: boolean;
}

/**
 * Keeps the `maxRanked` largest entries (in their original order) and sums the rest into one
 * trailing `otherLabel` entry, so a chart never needs more colours than it has. Zero and negative
 * values are dropped. `otherValue` is a remainder the caller already left out of `data`; it always
 * joins the merged entry. A lone leftover entry keeps its own name instead of becoming "other".
 * `hasOther` says the last item is the remainder slice.
 */
export function collapseSmall(
  data: readonly Share[],
  maxRanked: number,
  otherLabel: string,
  otherValue = 0,
): CollapsedShares {
  const positive = data.filter((d) => d.value > 0);
  const extra = Math.max(0, otherValue);
  if (positive.length <= maxRanked && extra === 0) return { items: positive, hasOther: false };
  const keep = new Set([...positive].sort((a, b) => b.value - a.value).slice(0, Math.max(1, maxRanked)));
  const rest = positive.filter((d) => !keep.has(d));
  const merged =
    rest.length === 1 && extra === 0
      ? rest[0]
      : { label: otherLabel, value: rest.reduce((sum, d) => sum + d.value, extra) };
  return { items: [...positive.filter((d) => keep.has(d)), merged], hasOther: true };
}
