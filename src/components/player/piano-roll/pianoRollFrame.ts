import { roundRectPath } from '../../../utils/canvasDraw';
import { formatTime } from '../../../utils/timeFormat';
import { COLORS, FONT_MONO, drawPianoKeyLabel, noteColor } from './pianoRollLayers';
import {
  clamp,
  fitLabelFontPx,
  isNoteActive,
  noteOverlaps,
  pitchToY,
  rulerTicks,
  timeToX,
  visibleGridLines,
  visibleNoteRange,
  type NoteIndex,
  type PitchAxis,
  type PitchRange,
  type TimeAxis,
} from './pianoRollModel';
import type { DetectedNote } from '../../../types/analysis';

// The parts of a piano roll frame that change while it plays. Static parts are in pianoRollLayers.

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The visible time window: axis plus its two ends in ms. */
interface TimeWindow {
  roll: Rect;
  time: TimeAxis;
  t0: number;
  t1: number;
}

const NOTE_MIN_WIDTH = 3;
/** Below this row height a label would be unreadable. */
const MIN_LABEL_KEY_HEIGHT = 10;
/** Label padding from the note edge (on each side). */
const LABEL_PAD_PX = 4;
const SCROLLBAR_WIDTH = 6;
const SCROLLBAR_MIN_THUMB = 24;
const EDGE_MARKER_HEIGHT = 18;

/** Fades of the two edge markers, kept while the note area stays in place. */
export interface EdgeGradients {
  key: string;
  top: CanvasGradient;
  bottom: CanvasGradient;
}

export function edgeGradients(ctx: CanvasRenderingContext2D, roll: { y: number; h: number }, cached: EdgeGradients | null): EdgeGradients {
  const key = `${roll.y}:${roll.h}`;
  if (cached?.key === key) return cached;
  const fade = (from: number, to: number) => {
    const gradient = ctx.createLinearGradient(0, from, 0, to);
    gradient.addColorStop(0, COLORS.edgeMarker);
    gradient.addColorStop(1, COLORS.edgeMarkerFade);
    return gradient;
  };
  const bottom = roll.y + roll.h;
  return { key, top: fade(roll.y, roll.y + EDGE_MARKER_HEIGHT), bottom: fade(bottom, bottom - EDGE_MARKER_HEIGHT) };
}

/** Translucent strip with a triangle on the top / bottom edge: "there are more notes here, scroll". */
export function drawEdgeMarker(ctx: CanvasRenderingContext2D, roll: Rect, edge: 'top' | 'bottom', gradients: EdgeGradients) {
  const h = EDGE_MARKER_HEIGHT;
  const y0 = edge === 'top' ? roll.y : roll.y + roll.h;
  const y1 = edge === 'top' ? roll.y + h : roll.y + roll.h - h;
  ctx.fillStyle = gradients[edge];
  ctx.fillRect(roll.x, Math.min(y0, y1), roll.w, h);
  const cx = roll.x + 14;
  const tip = edge === 'top' ? y0 + 3 : y0 - 3;
  const base = edge === 'top' ? y0 + 10 : y0 - 10;
  ctx.fillStyle = COLORS.edgeMarkerArrow;
  ctx.beginPath();
  ctx.moveTo(cx, tip);
  ctx.lineTo(cx - 5, base);
  ctx.lineTo(cx + 5, base);
  ctx.closePath();
  ctx.fill();
}

/** Vertical scrollbar along the right edge of the note area: track and thumb in CSS pixels. */
export function scrollbarGeometry(roll: Rect, viewRows: number, maxScroll: number, scrollRows: number) {
  const totalRows = viewRows + maxScroll;
  const thumbH = clamp((viewRows / totalRows) * roll.h, SCROLLBAR_MIN_THUMB, roll.h);
  const travel = Math.max(1, roll.h - thumbH);
  const thumbY = roll.y + (maxScroll > 0 ? (scrollRows / maxScroll) * travel : 0);
  return { x: roll.x + roll.w - SCROLLBAR_WIDTH - 2, thumbY, thumbH, travel };
}

/** Beat and bar lines, one device pixel wide. */
export function drawGrid(ctx: CanvasRenderingContext2D, { roll, time, t0, t1, bpm, dpr }: TimeWindow & { bpm: number; dpr: number }) {
  const line = 1 / dpr;
  for (const g of visibleGridLines(t0, t1, bpm, time.pxPerSec)) {
    const x = Math.round(timeToX(time, g.ms) * dpr) / dpr;
    if (x < roll.x || x > roll.x + roll.w) continue;
    ctx.fillStyle = g.bar ? COLORS.bar : COLORS.beat;
    ctx.fillRect(x, roll.y, line, roll.h);
  }
}

interface NotesFrame extends TimeWindow {
  index: NoteIndex;
  range: PitchRange;
  pitch: PitchAxis;
  position: number;
  showLabels: boolean;
  hover: DetectedNote | null;
  /** Filled with the pitches that sound now; reused between frames. */
  active: number[];
}

/** The notes of the visible window. The caller clips to the note area. */
export function drawNotes(ctx: CanvasRenderingContext2D, frame: NotesFrame) {
  const { index, range, roll, time, pitch, t0, t1, position, showLabels, hover, active } = frame;
  const { keyHeight } = pitch;
  const labelFontPx = clamp(keyHeight - 4, 9, 18);
  const drawLabels = showLabels && keyHeight >= MIN_LABEL_KEY_HEIGHT;
  const labelFont = (px: number) => `600 ${px}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  let currentFontPx = labelFontPx;
  ctx.font = labelFont(currentFontPx);
  ctx.textBaseline = 'middle';
  active.length = 0;
  const [first, last] = visibleNoteRange(index, t0, t1);
  let currentFill = '';
  for (let i = first; i < last; i++) {
    const note = index.notes[i];
    if (!noteOverlaps(note, t0, t1)) continue;
    if (note.midi_pitch < range.minMidi || note.midi_pitch > range.maxMidi) continue;
    const y = pitchToY(pitch, note.midi_pitch);
    if (y + keyHeight < roll.y || y > roll.y + roll.h) continue;
    const x = timeToX(time, note.onset_ms);
    const w = Math.max(NOTE_MIN_WIDTH, (note.duration_ms / 1000) * time.pxPerSec - 1);
    const isActive = isNoteActive(note, position);
    if (isActive) active.push(note.midi_pitch);

    const fill = isActive ? COLORS.noteActive : noteColor(note.stem);
    if (fill !== currentFill) {
      ctx.fillStyle = fill;
      currentFill = fill;
    }
    // With labels the note background does not go below 0.75 opacity, otherwise dark text loses contrast.
    const velocityAlpha = clamp(note.velocity / 127, 0, 1);
    ctx.globalAlpha = isActive ? 1 : drawLabels ? 0.75 + 0.25 * velocityAlpha : 0.5 + 0.5 * velocityAlpha;
    ctx.beginPath();
    roundRectPath(ctx, x, y + 1, w, keyHeight - 2, Math.min(3, w / 2));
    ctx.fill();
    ctx.globalAlpha = 1;
    if (isActive || note === hover) {
      ctx.strokeStyle = COLORS.noteOutline;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (drawLabels) {
      // The label starts at the left edge of the visible part of the note and must fit in it (shrink the font or skip it).
      const labelX = Math.max(x, roll.x) + LABEL_PAD_PX;
      const room = x + w - labelX - LABEL_PAD_PX;
      const fontPx = fitLabelFontPx(note.pitch_name.length, room, labelFontPx);
      if (fontPx !== null) {
        if (fontPx !== currentFontPx) {
          ctx.font = labelFont(fontPx);
          currentFontPx = fontPx;
        }
        ctx.fillStyle = COLORS.noteLabel;
        currentFill = '';
        ctx.fillText(note.pitch_name, labelX, y + keyHeight / 2);
      }
    }
  }
  ctx.globalAlpha = 1;
}

export function drawScrollbar(ctx: CanvasRenderingContext2D, roll: Rect, bar: ReturnType<typeof scrollbarGeometry>) {
  ctx.fillStyle = COLORS.scrollTrack;
  roundRectPath(ctx, bar.x, roll.y, SCROLLBAR_WIDTH, roll.h, SCROLLBAR_WIDTH / 2);
  ctx.fill();
  ctx.fillStyle = COLORS.scrollThumb;
  roundRectPath(ctx, bar.x, bar.thumbY, SCROLLBAR_WIDTH, bar.thumbH, SCROLLBAR_WIDTH / 2);
  ctx.fill();
}

interface ActiveKeysFrame {
  roll: Rect;
  pitch: PitchAxis;
  keyWidth: number;
  showAllKeyLabels: boolean;
  active: readonly number[];
}

/** Highlights the keys that sound now. */
export function drawActiveKeys(ctx: CanvasRenderingContext2D, { roll, pitch, keyWidth, showAllKeyLabels, active }: ActiveKeysFrame) {
  const { keyHeight } = pitch;
  for (const midi of active) {
    const y = pitchToY(pitch, midi);
    if (y + keyHeight < roll.y || y > roll.y + roll.h) continue;
    ctx.fillStyle = COLORS.keyActive;
    ctx.fillRect(1, y + 1, keyWidth - 3, keyHeight - 2);
    drawPianoKeyLabel(ctx, midi, y, keyHeight, showAllKeyLabels, true);
  }
}

interface RulerFrame extends TimeWindow {
  width: number;
  rulerHeight: number;
  dpr: number;
  playheadX: number;
}

export function drawRuler(ctx: CanvasRenderingContext2D, { width, rulerHeight, roll, time, t0, t1, dpr, playheadX }: RulerFrame) {
  const line = 1 / dpr;
  ctx.fillStyle = COLORS.rulerBg;
  ctx.fillRect(0, 0, width, rulerHeight);
  ctx.fillStyle = COLORS.rulerTick;
  ctx.font = FONT_MONO;
  ctx.textBaseline = 'middle';
  for (const tick of rulerTicks(t0, t1, time.pxPerSec)) {
    const x = Math.round(timeToX(time, tick.ms) * dpr) / dpr;
    ctx.fillStyle = COLORS.rulerTick;
    ctx.fillRect(x, rulerHeight - 5, line, 5);
    ctx.fillStyle = COLORS.rulerText;
    ctx.fillText(formatTime(tick.ms), x + 4, rulerHeight / 2);
  }
  if (playheadX >= roll.x && playheadX <= roll.x + roll.w) {
    ctx.fillStyle = COLORS.playhead;
    ctx.beginPath();
    ctx.moveTo(playheadX - 5, 0);
    ctx.lineTo(playheadX + 5, 0);
    ctx.lineTo(playheadX, 7);
    ctx.closePath();
    ctx.fill();
  }
}
