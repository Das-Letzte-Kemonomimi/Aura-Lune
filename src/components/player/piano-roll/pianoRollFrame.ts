import { roundRectPath } from '../../../utils/canvasDraw';
import { formatTime } from '../../../utils/timeFormat';
import { withColors } from '../canvasArt';
import { COLORS, drawPianoKeyLabel, FONT_MONO, noteColor } from './pianoRollLayers';
import {
  clamp,
  fitLabelFontPx,
  hiddenNotesBeyondView,
  isNoteActive,
  KEY_WIDTH,
  noteOverlaps,
  pitchSpanInWindow,
  pitchToY,
  rulerTicks,
  RULER_HEIGHT,
  timeToX,
  visibleGridLines,
  visibleNoteRange,
  type NoteIndex,
  type PitchAxis,
  type Rect,
  type RollLayout,
  type TimeAxis,
} from './pianoRollModel';
import type { DetectedNote } from '../../../types/analysis';

// The parts of a piano roll frame that change while it plays. Static parts are in pianoRollLayers.

/** Where one frame draws things. Pointer positions are turned into notes, times and rows with the last one. */
export interface RollFrame extends RollLayout {
  dpr: number;
  time: TimeAxis;
  /** The ends of the visible time window (ms). */
  t0: number;
  t1: number;
  pitch: PitchAxis;
  /** Rows that fit in the note area. */
  viewRows: number;
  /** Maximum scroll in rows (0 = everything fits). */
  maxScroll: number;
  /** The playing position (ms). */
  position: number;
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

function edgeGradients(ctx: CanvasRenderingContext2D, roll: Rect): EdgeGradients {
  const fade = (from: number, to: number) =>
    withColors(ctx.createLinearGradient(0, from, 0, to), [COLORS.edgeMarker, COLORS.edgeMarkerFade]);
  const bottom = roll.y + roll.h;
  return {
    key: `${roll.y}:${roll.h}`,
    top: fade(roll.y, roll.y + EDGE_MARKER_HEIGHT),
    bottom: fade(bottom, bottom - EDGE_MARKER_HEIGHT),
  };
}

/** Marks the edges beyond which the time window has more notes. Returns the gradients to keep for the next frame. */
export function drawEdgeMarkers(
  ctx: CanvasRenderingContext2D,
  { roll, pitch, viewRows, t0, t1 }: RollFrame,
  index: NoteIndex,
  cached: EdgeGradients | null,
): EdgeGradients | null {
  const hidden = hiddenNotesBeyondView({
    span: pitchSpanInWindow(index, t0, t1),
    maxMidi: pitch.maxMidi,
    viewRows,
    scrollRows: pitch.scrollRows,
  });
  if (!hidden.above && !hidden.below) return cached;
  const gradients = cached?.key === `${roll.y}:${roll.h}` ? cached : edgeGradients(ctx, roll);
  if (hidden.above) drawEdgeMarker(ctx, roll, 'top', gradients);
  if (hidden.below) drawEdgeMarker(ctx, roll, 'bottom', gradients);
  return gradients;
}

/** Translucent strip with a triangle on the top / bottom edge: "there are more notes here, scroll". */
function drawEdgeMarker(ctx: CanvasRenderingContext2D, roll: Rect, edge: 'top' | 'bottom', gradients: EdgeGradients) {
  const y = edge === 'top' ? roll.y : roll.y + roll.h;
  const inwards = edge === 'top' ? 1 : -1;
  ctx.fillStyle = gradients[edge];
  ctx.fillRect(roll.x, edge === 'top' ? y : y - EDGE_MARKER_HEIGHT, roll.w, EDGE_MARKER_HEIGHT);
  const cx = roll.x + 14;
  ctx.fillStyle = COLORS.edgeMarkerArrow;
  ctx.beginPath();
  ctx.moveTo(cx, y + 3 * inwards);
  ctx.lineTo(cx - 5, y + 10 * inwards);
  ctx.lineTo(cx + 5, y + 10 * inwards);
  ctx.closePath();
  ctx.fill();
}

/** Vertical scrollbar along the right edge of the note area: track and thumb in CSS pixels. */
export function scrollbarGeometry({ roll, viewRows, maxScroll, pitch }: RollFrame) {
  const thumbH = clamp((viewRows / (viewRows + maxScroll)) * roll.h, SCROLLBAR_MIN_THUMB, roll.h);
  const travel = Math.max(1, roll.h - thumbH);
  const thumbY = roll.y + (pitch.scrollRows / maxScroll) * travel;
  return { x: roll.x + roll.w - SCROLLBAR_WIDTH - 2, thumbY, thumbH, travel };
}

/** Beat and bar lines, one device pixel wide. */
export function drawGrid(ctx: CanvasRenderingContext2D, { roll, time, t0, t1, dpr }: RollFrame, bpm: number) {
  for (const g of visibleGridLines(t0, t1, bpm, time.pxPerSec)) {
    const x = Math.round(timeToX(time, g.ms) * dpr) / dpr;
    if (x < roll.x || x > roll.x + roll.w) continue;
    ctx.fillStyle = g.bar ? COLORS.bar : COLORS.beat;
    ctx.fillRect(x, roll.y, 1 / dpr, roll.h);
  }
}

/** The notes of the visible window. The caller clips to the note area. `active` is filled with the pitches that sound now. */
export function drawNotes(
  ctx: CanvasRenderingContext2D,
  { roll, time, pitch, t0, t1, position }: RollFrame,
  index: NoteIndex,
  showLabels: boolean,
  hover: DetectedNote | null,
  active: number[],
) {
  active.length = 0;
  const { keyHeight } = pitch;
  const labelFontPx = clamp(keyHeight - 4, 9, 18);
  const drawLabels = showLabels && keyHeight >= MIN_LABEL_KEY_HEIGHT;
  const labelFont = (px: number) => `600 ${px}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  let currentFontPx = labelFontPx;
  ctx.font = labelFont(currentFontPx);
  ctx.textBaseline = 'middle';
  const [first, last] = visibleNoteRange(index, t0, t1);
  let currentFill = '';
  for (let i = first; i < last; i++) {
    const note = index.notes[i];
    if (!noteOverlaps(note, t0, t1)) continue;
    if (note.midi_pitch < pitch.minMidi || note.midi_pitch > pitch.maxMidi) continue;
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
}

export function drawScrollbar(ctx: CanvasRenderingContext2D, frame: RollFrame) {
  const { roll } = frame;
  const bar = scrollbarGeometry(frame);
  ctx.beginPath();
  roundRectPath(ctx, bar.x, roll.y, SCROLLBAR_WIDTH, roll.h, SCROLLBAR_WIDTH / 2);
  ctx.fillStyle = COLORS.scrollTrack;
  ctx.fill();
  ctx.beginPath();
  roundRectPath(ctx, bar.x, bar.thumbY, SCROLLBAR_WIDTH, bar.thumbH, SCROLLBAR_WIDTH / 2);
  ctx.fillStyle = COLORS.scrollThumb;
  ctx.fill();
}

/** Highlights the keys that sound now. */
export function drawActiveKeys(
  ctx: CanvasRenderingContext2D,
  { roll, pitch }: RollFrame,
  active: readonly number[],
  showAllKeyLabels: boolean,
) {
  const { keyHeight } = pitch;
  for (const midi of active) {
    const y = pitchToY(pitch, midi);
    if (y + keyHeight < roll.y || y > roll.y + roll.h) continue;
    ctx.fillStyle = COLORS.keyActive;
    ctx.fillRect(1, y + 1, KEY_WIDTH - 3, keyHeight - 2);
    drawPianoKeyLabel(ctx, midi, y, keyHeight, showAllKeyLabels, true);
  }
}

/** The time ruler with the playhead's marker. */
export function drawRuler(ctx: CanvasRenderingContext2D, { roll, time, t0, t1, dpr, position }: RollFrame) {
  ctx.fillStyle = COLORS.rulerBg;
  ctx.fillRect(0, 0, roll.x + roll.w, RULER_HEIGHT);
  ctx.font = FONT_MONO;
  ctx.textBaseline = 'middle';
  for (const ms of rulerTicks(t0, t1, time.pxPerSec)) {
    const x = Math.round(timeToX(time, ms) * dpr) / dpr;
    ctx.fillStyle = COLORS.rulerTick;
    ctx.fillRect(x, RULER_HEIGHT - 5, 1 / dpr, 5);
    ctx.fillStyle = COLORS.rulerText;
    ctx.fillText(formatTime(ms), x + 4, RULER_HEIGHT / 2);
  }
  const playheadX = timeToX(time, position);
  if (playheadX < roll.x || playheadX > roll.x + roll.w) return;
  ctx.fillStyle = COLORS.playhead;
  ctx.beginPath();
  ctx.moveTo(playheadX - 5, 0);
  ctx.lineTo(playheadX + 5, 0);
  ctx.lineTo(playheadX, 7);
  ctx.closePath();
  ctx.fill();
}

/** The whole track at the bottom, with the visible stretch and the playhead. */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  { dpr, t0, t1, position }: RollFrame,
  minimap: Rect,
  image: HTMLCanvasElement,
  durationMs: number,
) {
  const { x, y, w, h } = minimap;
  const xOf = (ms: number) => x + clamp(ms / durationMs, 0, 1) * w;
  ctx.fillStyle = COLORS.minimapBg;
  ctx.fillRect(0, y, KEY_WIDTH, h);
  ctx.drawImage(image, x, y, w, h);
  const viewX = xOf(t0);
  const viewW = Math.max(3, clamp((t1 - t0) / durationMs, 0, 1) * w);
  ctx.fillStyle = COLORS.minimapView;
  ctx.fillRect(viewX, y + 1, Math.min(viewW, x + w - viewX), h - 2);
  ctx.fillStyle = COLORS.minimapViewBorder;
  ctx.fillRect(viewX, y + 1, 1 / dpr, h - 2);
  ctx.fillStyle = COLORS.playhead;
  ctx.fillRect(xOf(position) - 1, y, 2, h);
}

/** Limits drawing to `rect` until the next `restore()`. */
export function clipTo(ctx: CanvasRenderingContext2D, { x, y, w, h }: Rect) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
}
