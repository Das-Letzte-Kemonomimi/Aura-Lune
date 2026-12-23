/**
 * Static waveform layers: the wave body of the whole-track styles and of the DJ wave's overview depends only on
 * (peaks, bands, size, colours), not on the playback position. It is drawn once into two offscreen canvases
 * (all unplayed / all played) and every progress tick only blits them with a clip at the playhead,
 * instead of rebuilding the spline or every bar 10×/s.
 */
import type { SpectralBandTriple } from '../../types/analysis';
import { roundRectPath } from '../../utils/canvasDraw';
import { rgba, type WaveColors } from './waveformColors';
import { bandShares, computeBarLayout, peakLevel, resampleBands, resamplePeaks, spectralColor } from './waveformGeometry';

export type LayeredWaveStyle = 'smooth' | 'bars' | 'mirror' | 'overview';

export interface WaveLayerSpec {
  style: LayeredWaveStyle;
  peaks: number[];
  /** Spectral colours per peak (empty or a different length = monochrome gradient). */
  bands: SpectralBandTriple[];
  /** CSS size (px). */
  width: number;
  height: number;
  colors: WaveColors;
}

export interface WaveLayers {
  unplayed: HTMLCanvasElement;
  played: HTMLCanvasElement;
}

/** Gradient of the played part along the track (start → end colour). */
export function horizontalPlayedGradient(
  ctx: CanvasRenderingContext2D,
  width: number,
  colors: WaveColors,
): CanvasGradient {
  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0, colors.start);
  grad.addColorStop(1, colors.end);
  return grad;
}

function hasSpectral(spec: WaveLayerSpec): boolean {
  return spec.bands.length > 0 && spec.bands.length === spec.peaks.length;
}

/**
 * Bar layout of the `bars` / `mirror` styles. Mirror shows the fine buckets of the analysis (see
 * `WAVEFORM_BUCKETS`) as thin bars; Cyber Bars pools them into wide LED columns.
 */
export function barLayoutFor(spec: Pick<WaveLayerSpec, 'style' | 'width' | 'peaks'>) {
  return spec.style === 'mirror'
    ? computeBarLayout(spec.width, spec.peaks.length, 1, 1.5)
    : computeBarLayout(spec.width, spec.peaks.length, 2, 4);
}

/**
 * The x (CSS px) up to which the played layer is shown. Smooth and overview: exactly the playhead.
 * Bars/mirror: a bar counts as played once its centre is at or left of the playhead, so the clip
 * snaps into the gap after the last played bar (a bar is never cut in half).
 */
export function playedClipX(spec: WaveLayerSpec, currentX: number): number {
  if (currentX <= 0) return 0;
  if (spec.style === 'smooth' || spec.style === 'overview') return Math.min(spec.width, currentX);
  const { count, barWidth, step } = barLayoutFor(spec);
  const reach = currentX - barWidth / 2;
  if (reach < 0) return 0;
  const played = Math.min(count, Math.floor(reach / step) + 1);
  if (played >= count) return spec.width;
  return played * step - (step - barWidth) / 2;
}

/** Opacity of the frequency colours before and after the playhead. */
const BAND_UNPLAYED_ALPHA = 0.48;
const BAND_PLAYED_ALPHA = 1;

/** Rounds a coordinate to whole device pixels, so bars and segments stay crisp at any scale. */
type Snap = (value: number) => number;

type LayerDrawer = (ctx: CanvasRenderingContext2D, spec: WaveLayerSpec, played: boolean, snap: Snap) => void;

/** Horizontal distance of the smooth outline's points (px), at least: closer ones only add jitter. */
const SMOOTH_POINT_STEP = 3;
/** Half the thickness (px) of the outline in silence. */
const SMOOTH_MIN_HALF = 0.75;

/** One pass of a 1-2-1 average: calms the outline without moving its peaks. */
function soften(values: readonly number[]): number[] {
  return values.map((v, i) => (((values[i - 1] ?? v) + 2 * v + (values[i + 1] ?? v)) / 4));
}

/** Adds a Catmull-Rom curve through the points to the path, which already stands on the first one. */
function curveThrough(ctx: CanvasRenderingContext2D, xs: readonly number[], ys: readonly number[]): void {
  const last = xs.length - 1;
  for (let i = 0; i < last; i++) {
    const before = Math.max(0, i - 1);
    const after = Math.min(last, i + 2);
    ctx.bezierCurveTo(
      xs[i] + (xs[i + 1] - xs[before]) / 6,
      ys[i] + (ys[i + 1] - ys[before]) / 6,
      xs[i + 1] - (xs[after] - xs[i]) / 6,
      ys[i + 1] - (ys[after] - ys[i]) / 6,
      xs[i + 1],
      ys[i + 1],
    );
  }
}

/** Smooth Wave: one calm filled outline in the theme's gradient. */
const drawSmooth: LayerDrawer = (ctx, spec, played) => {
  const { width, height, colors } = spec;
  const pooled = soften(resamplePeaks(spec.peaks, Math.max(2, width / SMOOTH_POINT_STEP)).map(peakLevel));
  // The curve needs at least 2 points (otherwise division by zero → NaN).
  const levels = pooled.length >= 2 ? pooled : [pooled[0] ?? 0, pooled[0] ?? 0];
  const midY = height / 2;
  const xs = levels.map((_, i) => (i * width) / (levels.length - 1));
  const halves = levels.map((level) => Math.max(SMOOTH_MIN_HALF, level * (midY - 4)));
  const top = halves.map((half) => midY - half);
  const bottom = halves.map((half) => midY + half);

  ctx.beginPath();
  ctx.moveTo(xs[0], top[0]);
  curveThrough(ctx, xs, top);
  ctx.lineTo(width, bottom[bottom.length - 1]);
  curveThrough(ctx, [...xs].reverse(), [...bottom].reverse());
  ctx.closePath();
  ctx.fillStyle = played ? horizontalPlayedGradient(ctx, width, colors) : colors.unplayed;
  ctx.fill();
};

/** Height of one LED and its gap (px). */
const LED_HEIGHT = 3;
const LED_PITCH = 4;
const LED_OFF = 'rgba(255, 255, 255, 0.07)';

/** Cyber Bars: wide columns of LED segments, coloured by the strongest frequencies. */
const drawBars: LayerDrawer = (ctx, spec, played, snap) => {
  const { height, colors } = spec;
  const { count, barWidth, step } = barLayoutFor(spec);
  const peaks = resamplePeaks(spec.peaks, count);
  const bands = hasSpectral(spec) ? resampleBands(spec.bands, count) : [];
  const rows = Math.max(1, Math.floor((height - 4) / LED_PITCH));
  const floor = height - 2;

  /** Adds rows `from..to` (0 = bottom) of a column to the path. */
  const addLeds = (column: number, from: number, to: number) => {
    const x = snap(column * step);
    const w = snap(column * step + barWidth) - x;
    for (let row = from; row < to; row++) {
      const y = snap(floor - row * LED_PITCH - LED_HEIGHT);
      ctx.rect(x, y, w, snap(floor - row * LED_PITCH) - y);
    }
  };
  const lit = peaks.map((peak) => Math.round(peakLevel(peak) * rows));

  ctx.beginPath();
  lit.forEach((n, i) => addLeds(i, n, rows));
  ctx.fillStyle = LED_OFF;
  ctx.fill();

  if (bands.length === 0) {
    ctx.beginPath();
    lit.forEach((n, i) => addLeds(i, 0, n));
    ctx.fillStyle = played ? horizontalPlayedGradient(ctx, spec.width, colors) : colors.unplayed;
    ctx.fill();
    return;
  }
  lit.forEach((n, i) => {
    if (n === 0) return;
    ctx.beginPath();
    addLeds(i, 0, n);
    ctx.fillStyle = spectralColor(bands[i], colors.bands, played ? BAND_PLAYED_ALPHA : BAND_UNPLAYED_ALPHA);
    ctx.fill();
  });
};

/** Mirror Spectrum: loudness above the line, its bass, mids and treble (from the line down) below it. */
const drawMirror: LayerDrawer = (ctx, spec, played, snap) => {
  const { width, height, colors } = spec;
  const { count, barWidth, step } = barLayoutFor(spec);
  const levels = resamplePeaks(spec.peaks, count).map(peakLevel);
  const bands = hasSpectral(spec) ? resampleBands(spec.bands, count) : [];
  const lineY = Math.round(height / 2);
  const upper = lineY - 4;
  const lower = height - lineY - 4;
  const column = (i: number): [x: number, w: number] => {
    const x = snap(i * step);
    return [x, snap(i * step + barWidth) - x];
  };

  ctx.beginPath();
  levels.forEach((level, i) => {
    const [x, w] = column(i);
    const h = level * upper;
    if (h > 0) roundRectPath(ctx, x, lineY - 1 - h, w, h, [w / 2, w / 2, 0, 0]);
  });
  ctx.fillStyle = played ? horizontalPlayedGradient(ctx, width, colors) : colors.unplayed;
  ctx.fill();

  if (bands.length === 0) {
    ctx.beginPath();
    levels.forEach((level, i) => {
      const [x, w] = column(i);
      ctx.rect(x, lineY + 1, w, level * lower);
    });
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fill();
    ctx.restore();
  } else {
    const shares = bands.map(bandShares);
    const alpha = played ? BAND_PLAYED_ALPHA : BAND_UNPLAYED_ALPHA;
    // One path per band: a layer is three fills instead of one per bar.
    (['low', 'mid', 'high'] as const).forEach((name, band) => {
      ctx.beginPath();
      levels.forEach((level, i) => {
        const [x, w] = column(i);
        const depth = level * lower;
        const above = shares[i].slice(0, band).reduce((sum, share) => sum + share, 0);
        const y = lineY + 1 + above * depth;
        ctx.rect(x, y, w, shares[i][band] * depth);
      });
      ctx.fillStyle = rgba(colors.bands[name], alpha);
      ctx.fill();
    });
  }

  // The centre line: all that is left of a silent stretch.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.fillRect(0, lineY - 0.5, width, 1);
};

/** The slim strip above the DJ wave: the loudness of the whole track, one column per pixel. */
const drawOverview: LayerDrawer = (ctx, spec, played, snap) => {
  const { width, height, colors } = spec;
  const levels = resamplePeaks(spec.peaks, width).map(peakLevel);
  const step = width / levels.length;
  ctx.beginPath();
  levels.forEach((level, i) => {
    const x = snap(i * step);
    const h = Math.max(1, level * (height - 2));
    ctx.rect(x, (height - h) / 2, snap((i + 1) * step) - x, h);
  });
  ctx.fillStyle = played ? horizontalPlayedGradient(ctx, width, colors) : colors.unplayed;
  ctx.fill();
};

const DRAWERS: Record<LayeredWaveStyle, LayerDrawer> = {
  overview: drawOverview,
  smooth: drawSmooth,
  bars: drawBars,
  mirror: drawMirror,
};

function renderLayer(
  spec: WaveLayerSpec,
  backingWidth: number,
  backingHeight: number,
  played: boolean,
): HTMLCanvasElement | null {
  const layer = document.createElement('canvas');
  layer.width = backingWidth;
  layer.height = backingHeight;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(backingWidth / spec.width, 0, 0, backingHeight / spec.height, 0, 0);
  const scale = backingWidth / spec.width;
  DRAWERS[spec.style](ctx, spec, played, (value) => Math.round(value * scale) / scale);
  return layer;
}

/** Draws both layers at the backing (device pixel) size; null when no 2D context is available. */
export function renderWaveLayers(spec: WaveLayerSpec, backingWidth: number, backingHeight: number): WaveLayers | null {
  if (spec.width <= 0 || spec.height <= 0 || spec.peaks.length === 0) return null;
  const unplayed = renderLayer(spec, backingWidth, backingHeight, false);
  const played = renderLayer(spec, backingWidth, backingHeight, true);
  if (!unplayed || !played) return null;
  return { unplayed, played };
}

/**
 * Blits the layers onto `ctx` (whose transform maps CSS px to the backing store): everything unplayed,
 * then the played layer up to `clipX` (CSS px). Copies are 1:1 in device pixels.
 */
export function blitWaveLayers(ctx: CanvasRenderingContext2D, layers: WaveLayers, cssWidth: number, clipX: number): void {
  const backingWidth = layers.unplayed.width;
  const backingHeight = layers.unplayed.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layers.unplayed, 0, 0);
  const clipPx = Math.min(backingWidth, Math.round((clipX / cssWidth) * backingWidth));
  if (clipPx > 0) {
    ctx.drawImage(layers.played, 0, 0, clipPx, backingHeight, 0, 0, clipPx, backingHeight);
  }
  ctx.restore();
}

/** The layers last drawn, drawn again only when something they show has changed. */
export class WaveLayerCache {
  private key = '';
  private peaks: number[] | null = null;
  private bands: SpectralBandTriple[] | null = null;
  private layers: WaveLayers | null = null;

  /** `colorKey` must change with `spec.colors`. */
  get(spec: WaveLayerSpec, backingWidth: number, backingHeight: number, colorKey: string): WaveLayers | null {
    const key = `${spec.style}|${spec.width}x${spec.height}|${backingWidth}x${backingHeight}|${colorKey}`;
    if (this.key !== key || this.peaks !== spec.peaks || this.bands !== spec.bands) {
      this.key = key;
      this.peaks = spec.peaks;
      this.bands = spec.bands;
      this.layers = renderWaveLayers(spec, backingWidth, backingHeight);
    }
    return this.layers;
  }
}
