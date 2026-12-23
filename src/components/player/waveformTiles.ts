/**
 * The zoomed DJ wave. A whole track is far too long for one canvas (a 4-minute one is 16,000 px wide at
 * 16 s per screen), so it is drawn in tiles as they come into view. A frame only copies the few visible
 * tiles. Coordinates are device pixels, counted from the start of the track.
 */
import { rgba, type BandPalette } from './waveformColors';
import { BYTES_PER_FRAME, type WaveformDetail } from './waveformDetail';
import { peakLevel, spectralColor } from './waveformGeometry';

/** Width of a tile. */
export const TILE_WIDTH = 512;
/** Tiles kept beyond the visible ones, so a short drag back and forth redraws nothing. */
const SPARE_TILES = 6;
/** A bar with its gap is at least this wide (CSS px); frames closer together share one. */
const MIN_BAR_PITCH = 2.2;
/** Opacity of the part still to come. */
const UPCOMING_ALPHA = 0.48;

export interface ZoomedWaveSpec {
  detail: WaveformDetail;
  /** Device pixels per ms of the track. */
  pxPerMs: number;
  /** Device pixels per CSS px. */
  scale: number;
  /** Height of the canvas (device pixels). */
  height: number;
  palette: BandPalette;
}

export interface ZoomedBars {
  framesPerBar: number;
  /** Distance between the starts of two bars; may be a fraction. */
  pitch: number;
  /** Where bar 0 starts: a frame's middle lies one frame after its number. */
  offset: number;
  count: number;
}

export function zoomedBars({ detail, pxPerMs, scale }: Pick<ZoomedWaveSpec, 'detail' | 'pxPerMs' | 'scale'>): ZoomedBars {
  const pxPerFrame = (pxPerMs * 1000) / detail.frameRate;
  const framesPerBar = Math.max(1, Math.ceil((MIN_BAR_PITCH * scale) / pxPerFrame));
  return {
    framesPerBar,
    pitch: framesPerBar * pxPerFrame,
    offset: pxPerFrame / 2,
    count: Math.ceil(detail.frameCount / framesPerBar),
  };
}

/** The loudest level and the average bands of the frames behind one bar (`0..1`). */
function poolBar(detail: WaveformDetail, from: number, to: number) {
  let level = 0;
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let i = from * BYTES_PER_FRAME; i < to * BYTES_PER_FRAME; i += BYTES_PER_FRAME) {
    level = Math.max(level, detail.frames[i]);
    low += detail.frames[i + 1];
    mid += detail.frames[i + 2];
    high += detail.frames[i + 3];
  }
  const share = 1 / (255 * (to - from));
  return { level: level / 255, low: low * share, mid: mid * share, high: high * share };
}

/** Draws the bars that lie on tile `index`; one across the edge is drawn on both sides of it. */
export function drawTile(ctx: CanvasRenderingContext2D, spec: ZoomedWaveSpec, index: number): void {
  const { detail, scale, height, palette } = spec;
  const { framesPerBar, pitch, offset, count } = zoomedBars(spec);
  const left = index * TILE_WIDTH;
  const first = Math.max(0, Math.floor((left - offset) / pitch));
  const last = Math.min(count - 1, Math.ceil((left + TILE_WIDTH - offset) / pitch));
  const barWidth = Math.max(1, Math.round(pitch) - Math.max(1, Math.round(0.8 * scale)));
  const fullHeight = height - 8 * scale;

  for (let bar = first; bar <= last; bar++) {
    const from = bar * framesPerBar;
    const { level, low, mid, high } = poolBar(detail, from, Math.min(detail.frameCount, from + framesPerBar));
    const h = Math.max(Math.round(scale), Math.round(peakLevel(level * 100) * fullHeight));
    ctx.fillStyle = level > 0 ? spectralColor([low, mid, high], palette) : rgba(palette.mid, 1);
    ctx.fillRect(Math.round(offset + bar * pitch) - left, Math.round((height - h) / 2), barWidth, h);
  }
}

function renderTile(spec: ZoomedWaveSpec, index: number): HTMLCanvasElement | null {
  const tile = document.createElement('canvas');
  tile.width = TILE_WIDTH;
  tile.height = spec.height;
  const ctx = tile.getContext('2d');
  if (!ctx) return null;
  drawTile(ctx, spec, index);
  return tile;
}

/** Keeps the tiles last used; any change of the track, zoom, size or colours starts over. */
export class WaveformTileCache {
  private tiles = new Map<number, HTMLCanvasElement>();
  private spec: ZoomedWaveSpec | null = null;

  /**
   * Copies the visible part of the wave onto `ctx`: the track starts at `originX`, and what lies left of
   * `needleX` has been played. Whole device pixels keep the bars sharp and the tiles free of seams.
   */
  draw(ctx: CanvasRenderingContext2D, spec: ZoomedWaveSpec, originX: number, needleX: number): void {
    if (!sameSpec(this.spec, spec)) {
      this.tiles.clear();
      this.spec = spec;
    }
    const origin = Math.round(originX);
    const needle = Math.round(needleX);
    const width = ctx.canvas.width;
    const { offset, pitch, count } = zoomedBars(spec);
    const lastTile = Math.floor((offset + count * pitch) / TILE_WIDTH);
    const from = Math.max(0, Math.floor(-origin / TILE_WIDTH));
    const to = Math.min(lastTile, Math.floor((width - 1 - origin) / TILE_WIDTH));

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let index = from; index <= to; index++) {
      const tile = this.tile(index, spec);
      if (!tile) continue;
      const x = origin + index * TILE_WIDTH;
      const copy = (start: number, end: number, alpha: number) => {
        const left = Math.max(x, start);
        const right = Math.min(x + TILE_WIDTH, end);
        if (right <= left) return;
        ctx.globalAlpha = alpha;
        ctx.drawImage(tile, left - x, 0, right - left, spec.height, left, 0, right - left, spec.height);
      };
      copy(0, needle, 1);
      copy(needle, width, UPCOMING_ALPHA);
    }
    ctx.restore();
    this.trim(Math.max(0, to - from + 1) + SPARE_TILES);
  }

  private tile(index: number, spec: ZoomedWaveSpec): HTMLCanvasElement | null {
    const tile = this.tiles.get(index) ?? renderTile(spec, index);
    if (!tile) return null;
    // Moves it to the end: the map keeps the least recently used tile first.
    this.tiles.delete(index);
    this.tiles.set(index, tile);
    return tile;
  }

  private trim(limit: number): void {
    for (const index of this.tiles.keys()) {
      if (this.tiles.size <= limit) return;
      this.tiles.delete(index);
    }
  }
}

function sameSpec(a: ZoomedWaveSpec | null, b: ZoomedWaveSpec): boolean {
  return (
    a !== null &&
    a.detail === b.detail &&
    a.pxPerMs === b.pxPerMs &&
    a.scale === b.scale &&
    a.height === b.height &&
    a.palette === b.palette
  );
}
