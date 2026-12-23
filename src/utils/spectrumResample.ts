/** Smooth resampling of spectrum bands to any column count (thin analyzer bars, line points). */

export type BandBuffer = { length: number; [index: number]: number };

/**
 * Resamples `srcCount` bands of `src` into `dstCount` values of `out` with a Catmull-Rom spline over
 * the band index (`t = j * (srcCount - 1) / (dstCount - 1)`), clamped to `0..1`. With fewer columns than bands a
 * column takes the highest band it covers, so a narrow tone is never skipped. Writes into `out`
 * without allocating and returns `dstCount`. One source band fills every column; no source → zeros.
 */
export function resampleBands(src: ArrayLike<number>, srcCount: number, dstCount: number, out: BandBuffer): number {
  if (dstCount <= 0) return 0;
  const n = Math.min(srcCount, src.length);
  if (n <= 0) {
    for (let j = 0; j < dstCount; j++) out[j] = 0;
    return dstCount;
  }
  if (n === 1) {
    const v = clamp01(src[0]);
    for (let j = 0; j < dstCount; j++) out[j] = v;
    return dstCount;
  }
  if (dstCount < n) {
    for (let j = 0; j < dstCount; j++) {
      let high = 0;
      for (let i = Math.floor((j * n) / dstCount); i < ((j + 1) * n) / dstCount; i++) high = Math.max(high, src[i]);
      out[j] = clamp01(high);
    }
    return dstCount;
  }
  const scale = (n - 1) / (dstCount - 1);
  const last = n - 1;
  for (let j = 0; j < dstCount; j++) {
    const t = j * scale;
    const i1 = Math.min(last, Math.floor(t));
    const f = t - i1;
    const p1 = src[i1];
    if (f === 0) {
      out[j] = clamp01(p1);
      continue;
    }
    const p0 = src[i1 > 0 ? i1 - 1 : 0];
    const p2 = src[Math.min(last, i1 + 1)];
    const p3 = src[Math.min(last, i1 + 2)];
    out[j] = clamp01(catmullRom(p0, p1, p2, p3, f));
  }
  return dstCount;
}

/** Uniform Catmull-Rom between `p1` and `p2` at `t` in `0..1`. */
function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function clamp01(v: number): number {
  if (!(v > 0)) return 0;
  return v > 1 ? 1 : v;
}
