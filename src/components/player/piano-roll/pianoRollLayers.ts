/**
 * Static Piano Roll layers, rendered to offscreen canvases and only blitted on each frame:
 * the keyboard + row background, and the density minimap. Rebuilt only when the size / DPR / range /
 * vertical scroll / data change, never when the playhead moves.
 */
import { createLayer } from '../canvasArt';
import {
  computeDensity,
  isBlackKey,
  KEY_WIDTH,
  midiNoteName,
  pitchToY,
  type NoteIndex,
  type PitchAxis,
  type Rect,
} from './pianoRollModel';

export const COLORS = {
  background: '#090a12',
  rowWhite: '#1a2133',
  rowBlack: '#111827',
  rowLine: 'rgba(51, 65, 85, 0.55)',
  rowLineOctave: 'rgba(148, 163, 184, 0.45)',
  keyWhite: '#f1f5f9',
  keyBlack: '#0b1020',
  keyBorder: '#475569',
  keyLabel: '#0f172a',
  keyLabelOnBlack: '#e2e8f0',
  keyActive: '#f43f5e',
  beat: 'rgba(100, 116, 139, 0.16)',
  bar: 'rgba(148, 163, 184, 0.34)',
  rulerBg: '#0d1020',
  rulerText: '#94a3b8',
  rulerTick: 'rgba(148, 163, 184, 0.5)',
  playhead: '#ec4899',
  noteMelody: '#c084fc',
  noteBass: '#38bdf8',
  noteDrums: '#facc15',
  noteActive: '#fb7185',
  // Dark text has ≥ 7:1 contrast on purple, blue, yellow and pink notes (white ≈ 2.4:1 on purple).
  noteLabel: '#0b1020',
  noteOutline: 'rgba(255, 255, 255, 0.9)',
  scrollTrack: 'rgba(148, 163, 184, 0.18)',
  scrollThumb: 'rgba(226, 232, 240, 0.6)',
  edgeMarker: 'rgba(236, 72, 153, 0.45)',
  edgeMarkerFade: 'rgba(236, 72, 153, 0)',
  edgeMarkerArrow: 'rgba(255, 255, 255, 0.9)',
  minimapBg: '#0d1020',
  minimapBar: 'rgba(192, 132, 252, 0.7)',
  minimapView: 'rgba(255, 255, 255, 0.14)',
  minimapViewBorder: 'rgba(255, 255, 255, 0.55)',
} as const;

export const FONT_MONO = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_KEY_LABEL = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_KEY_LABEL_COMPACT = 'bold 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
const MIN_ALL_KEY_LABELS_HEIGHT = 9;

export function drawPianoKeyLabel(
  ctx: CanvasRenderingContext2D,
  midi: number,
  y: number,
  keyHeight: number,
  showAllKeyLabels: boolean,
  onDark: boolean,
): void {
  if (midi % 12 !== 0 && (!showAllKeyLabels || keyHeight < MIN_ALL_KEY_LABELS_HEIGHT)) return;
  ctx.fillStyle = onDark ? COLORS.keyLabelOnBlack : COLORS.keyLabel;
  ctx.font = keyHeight < 11 ? FONT_KEY_LABEL_COMPACT : FONT_KEY_LABEL;
  ctx.textBaseline = 'middle';
  ctx.fillText(midiNoteName(midi), 6, y + keyHeight / 2);
}

export function noteColor(stem: string | undefined): string {
  if (stem === 'bass') return COLORS.noteBass;
  if (stem === 'drums') return COLORS.noteDrums;
  return COLORS.noteMelody;
}

/** A layer drawn in CSS pixels; the buffer is `dpr` times denser, so lines and text are sharp. */
function rollLayer(width: number, height: number, dpr: number): CanvasRenderingContext2D {
  const ctx = createLayer(width * dpr, height * dpr);
  ctx.setTransform(ctx.canvas.width / width, 0, 0, ctx.canvas.height / height, 0, 0);
  return ctx;
}

/**
 * Row background (black/white key stripes, divider lines, a stronger line at C) for the note area, and
 * the keyboard column. Two separate canvases, because they are drawn in different places and order.
 */
function renderRows(width: number, height: number, dpr: number, pitch: PitchAxis, showAllKeyLabels: boolean) {
  const rows = rollLayer(width, height, dpr);
  const keys = rollLayer(KEY_WIDTH, height, dpr);
  const { keyHeight } = pitch;
  rows.fillStyle = COLORS.background;
  rows.fillRect(0, 0, width, height);
  keys.fillStyle = COLORS.background;
  keys.fillRect(0, 0, KEY_WIDTH, height);

  for (let midi = pitch.minMidi; midi <= pitch.maxMidi; midi++) {
    const y = pitchToY(pitch, midi);
    if (y + keyHeight < 0 || y > height) continue;
    const black = isBlackKey(midi);
    rows.fillStyle = black ? COLORS.rowBlack : COLORS.rowWhite;
    rows.fillRect(0, y, width, keyHeight);
    rows.fillStyle = midi % 12 === 0 ? COLORS.rowLineOctave : COLORS.rowLine;
    rows.fillRect(0, y + keyHeight - 1, width, 1);

    keys.fillStyle = black ? COLORS.keyBlack : COLORS.keyWhite;
    keys.fillRect(0, y, KEY_WIDTH, keyHeight);
    keys.fillStyle = COLORS.keyBorder;
    keys.fillRect(0, y + keyHeight - 1, KEY_WIDTH, 1);
    drawPianoKeyLabel(keys, midi, y, keyHeight, showAllKeyLabels, black);
  }
  keys.fillStyle = COLORS.keyBorder;
  keys.fillRect(KEY_WIDTH - 1, 0, 1, height);
  return { rows: rows.canvas, keys: keys.canvas };
}

/** Note density bars for the whole track. */
function renderMinimap({ w, h }: Rect, dpr: number, density: readonly number[]): HTMLCanvasElement {
  const ctx = rollLayer(w, h, dpr);
  ctx.fillStyle = COLORS.minimapBg;
  ctx.fillRect(0, 0, w, h);
  const barW = w / density.length;
  ctx.fillStyle = COLORS.minimapBar;
  density.forEach((share, i) => {
    if (share === 0) return;
    const barH = Math.max(1, share * (h - 6));
    ctx.fillRect(i * barW, h - 3 - barH, Math.max(1, barW - 0.5), barH);
  });
  return ctx.canvas;
}

/** The layers last drawn, drawn again only when something they show has changed. */
export class PianoRollLayers {
  private drawnRows: (ReturnType<typeof renderRows> & { key: string }) | null = null;
  private drawnMinimap: { key: string; index: NoteIndex; image: HTMLCanvasElement } | null = null;

  rows(width: number, height: number, dpr: number, pitch: PitchAxis, showAllKeyLabels: boolean) {
    const { minMidi, maxMidi, keyHeight, scrollRows } = pitch;
    const key = `${width}x${height}@${dpr}|${minMidi}-${maxMidi}|${keyHeight}|${scrollRows}|${showAllKeyLabels}`;
    if (this.drawnRows?.key !== key) this.drawnRows = { key, ...renderRows(width, height, dpr, pitch, showAllKeyLabels) };
    return this.drawnRows;
  }

  minimap(rect: Rect, dpr: number, index: NoteIndex, durationMs: number): HTMLCanvasElement {
    const key = `${rect.w}x${rect.h}@${dpr}|${durationMs}`;
    if (this.drawnMinimap?.key !== key || this.drawnMinimap.index !== index) {
      const density = computeDensity(index.notes, durationMs, Math.max(1, Math.floor(rect.w / 2)));
      this.drawnMinimap = { key, index, image: renderMinimap(rect, dpr, density) };
    }
    return this.drawnMinimap.image;
  }
}
