import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useCanvasLoop } from '../../../hooks/useCanvasLoop';
import { currentPositionMs, livePlayback } from '../../../state/livePlayback';
import type { DetectedNote } from '../../../types/analysis';
import { easeDisplayPosition, extrapolatePositionMs, type ClockAnchor } from '../../../utils/playbackClock';
import { smoothTo } from '../../../utils/smoothing';
import { formatTimeMs } from '../../../utils/timeFormat';
import {
  clipTo,
  drawActiveKeys,
  drawEdgeMarkers,
  drawGrid,
  drawMinimap,
  drawNotes,
  drawRuler,
  drawScrollbar,
  type EdgeGradients,
  type RollFrame,
} from './pianoRollFrame';
import { COLORS, PianoRollLayers } from './pianoRollLayers';
import {
  clamp,
  clampOriginMs,
  computePitchRange,
  contains,
  followOriginMs,
  followScrollGoal,
  hitTestNote,
  KEY_WIDTH,
  maxScrollRows,
  pitchSpanInWindow,
  resolveKeyHeight,
  rollLayout,
  rowCount,
  timeToX,
  type NoteIndex,
  type Rect,
} from './pianoRollModel';
import { usePianoRollPointer } from './usePianoRollPointer';

export interface RollView {
  mode: 'follow' | 'free';
  pxPerSec: number;
  /** Row height (px); `null` = fitted automatically. */
  rowHeight: number | null;
}

export interface PianoRollCanvasProps extends RollView {
  index: NoteIndex;
  bpm: number;
  durationMs: number;
  isPlaying: boolean;
  /** Speed of the source time relative to real time (see `playbackSpeed`). */
  speed?: number;
  /** Position used until the first status arrives from the backend. */
  fallbackPositionMs: number;
  /** Note labels (e.g. D2, C4) inside the rectangles, when the note is wide enough. */
  showLabels: boolean;
  /** Show note names on every piano key instead of only C notes. */
  showAllKeyLabels: boolean;
  onViewChange: (change: Partial<RollView>) => void;
  onSeek: (positionMs: number) => void;
  /** Words of the note tooltip. */
  labels: { start: string; length: string; velocity: string };
  ariaLabel: string;
}

/**
 * The view as drawn. The pointer moves it at once, without waiting for the parent to render; the props
 * then bring the same values.
 */
export interface RollCamera extends RollView {
  /** Time at the left edge of the note area. */
  originMs: number;
  /** Rows scrolled down, fractions allowed. */
  scrollRows: number;
  /** Follow scrolls the rows on its own until the user scrolls them by hand (it resumes when Follow is turned on again). */
  followsRows: boolean;
}

/** Position difference (ms) below which the playhead counts as settled and the loop sleeps. */
const SETTLED_EPSILON_MS = 0.5;

/** Notes in this window around the playhead drive the vertical tracking in Follow mode. */
const FOLLOW_LOOKBEHIND_MS = 400;
const FOLLOW_LOOKAHEAD_MS = 3000;

export const PianoRollCanvas = React.memo(function PianoRollCanvas(props: PianoRollCanvasProps) {
  const { index, bpm, durationMs, isPlaying, speed = 1, fallbackPositionMs, showLabels, showAllKeyLabels } = props;
  const { mode, pxPerSec, rowHeight, labels } = props;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<RollCamera>({ mode, pxPerSec, rowHeight, originMs: 0, scrollRows: 0, followsRows: true });
  /** The last position from the backend and when it came. */
  const anchorRef = useRef<ClockAnchor | null>(null);
  const shownMsRef = useRef<number | null>(null);
  const frameRef = useRef<RollFrame | null>(null);
  const hoverRef = useRef<{ point: { x: number; y: number } | null; note: DetectedNote | null }>({ point: null, note: null });
  const activePitchesRef = useRef<number[]>([]);
  const edgeGradientsRef = useRef<EdgeGradients | null>(null);
  const [layers] = useState(() => new PianoRollLayers());
  const range = useMemo(() => computePitchRange(index.notes), [index]);

  /** Moves the playhead: the position is extrapolated between backend ticks (60+ Hz instead of 20 Hz). */
  const advancePlayhead = (dt: number) => {
    const now = performance.now();
    const reported = currentPositionMs(fallbackPositionMs);
    const anchor = anchorRef.current?.positionMs === reported ? anchorRef.current : { positionMs: reported, at: now };
    anchorRef.current = anchor;
    const target = extrapolatePositionMs(anchor, now, { speed, playing: isPlaying, durationMs });
    const position = easeDisplayPosition(shownMsRef.current, target, dt, isPlaying);
    shownMsRef.current = position;
    return { position, isMoving: isPlaying || Math.abs(position - target) >= SETTLED_EPSILON_MS };
  };

  /** Points the camera at `position` and measures the frame. */
  const aimCamera = (roll: Rect, minimap: Rect | null, dpr: number, position: number, dt: number) => {
    const camera = cameraRef.current;
    camera.originMs =
      camera.mode === 'follow'
        ? followOriginMs(position, roll.w, camera.pxPerSec)
        : clampOriginMs(camera.originMs, durationMs, roll.w, camera.pxPerSec);

    const rows = rowCount(range);
    const keyHeight = resolveKeyHeight(roll.h, rows, camera.rowHeight, showLabels);
    const maxScroll = maxScrollRows(roll.h, keyHeight, rows);
    const viewRows = roll.h / keyHeight;
    let isScrolling = false;
    if (maxScroll > 0 && camera.mode === 'follow' && camera.followsRows) {
      // The rows track the notes just before and after the playhead, moving only when they fall out of the window.
      const span = pitchSpanInWindow(index, position - FOLLOW_LOOKBEHIND_MS, position + FOLLOW_LOOKAHEAD_MS);
      const goal = followScrollGoal({ span, maxMidi: range.maxMidi, viewRows, current: camera.scrollRows, maxScroll });
      const next = dt === 0 ? goal : smoothTo(camera.scrollRows, goal, dt, 0.2);
      isScrolling = Math.abs(next - goal) >= 0.02;
      camera.scrollRows = isScrolling ? next : goal;
    }
    camera.scrollRows = clamp(camera.scrollRows, 0, maxScroll);

    const frame: RollFrame = {
      roll,
      minimap,
      dpr,
      time: { originMs: camera.originMs, pxPerSec: camera.pxPerSec, left: roll.x },
      t0: camera.originMs,
      t1: camera.originMs + (roll.w / camera.pxPerSec) * 1000,
      pitch: { ...range, keyHeight, top: roll.y, scrollRows: camera.scrollRows },
      viewRows,
      maxScroll,
      position,
    };
    frameRef.current = frame;
    return { frame, isScrolling };
  };

  const drawFrame = (ctx: CanvasRenderingContext2D, frame: RollFrame) => {
    const { roll, minimap, dpr, pitch, time, position, maxScroll } = frame;
    // The layer covers one extra row and is shifted by the fractional part, so it is rebuilt only when a whole row changes.
    const wholeRows = Math.floor(pitch.scrollRows);
    const layerY = roll.y - (pitch.scrollRows - wholeRows) * pitch.keyHeight;
    const layerHeight = Math.ceil(roll.h + pitch.keyHeight);
    const layerPitch = { ...pitch, top: 0, scrollRows: wholeRows };
    const { rows, keys } = layers.rows(roll.w, layerHeight, dpr, layerPitch, showAllKeyLabels);
    const active = activePitchesRef.current;

    clipTo(ctx, roll);
    ctx.drawImage(rows, roll.x, layerY, roll.w, layerHeight);
    drawGrid(ctx, frame, bpm);
    drawNotes(ctx, frame, index, showLabels, hoverRef.current.note, active);
    if (maxScroll > 0) edgeGradientsRef.current = drawEdgeMarkers(ctx, frame, index, edgeGradientsRef.current);
    ctx.fillStyle = COLORS.playhead;
    ctx.fillRect(timeToX(time, position) - 1, roll.y, 2, roll.h);
    if (maxScroll > 0) drawScrollbar(ctx, frame);
    ctx.restore();

    clipTo(ctx, { x: 0, y: roll.y, w: KEY_WIDTH, h: roll.h });
    ctx.drawImage(keys, 0, layerY, KEY_WIDTH, layerHeight);
    drawActiveKeys(ctx, frame, active, showAllKeyLabels);
    ctx.restore();

    drawRuler(ctx, frame);
    if (minimap && durationMs > 0) {
      drawMinimap(ctx, frame, minimap, layers.minimap(minimap, dpr, index, durationMs), durationMs);
    }
  };

  /** Names the note under the pointer, also while the notes scroll under a still one. */
  const updateTooltip = ({ roll, time, pitch }: RollFrame) => {
    const { point } = hoverRef.current;
    const note = point && contains(roll, point.x, point.y) ? hitTestNote({ index, time, pitch, ...point }) : null;
    if (note === hoverRef.current.note) return;
    hoverRef.current.note = note;
    const tooltip = tooltipRef.current;
    if (!tooltip) return;
    tooltip.style.display = note ? 'block' : 'none';
    if (!note) return;
    const length = (note.duration_ms / 1000).toFixed(2);
    tooltip.textContent = [
      note.pitch_name,
      `${labels.start} ${formatTimeMs(note.onset_ms)}`,
      `${labels.length} ${length} s`,
      `${labels.velocity} ${note.velocity}`,
    ].join(' · ');
  };

  const { canvasRef, invalidate } = useCanvasLoop(({ ctx, width, height, dpr, dt }) => {
    const { roll, minimap } = rollLayout(width, height);
    if (roll.w <= 0 || roll.h <= 0) return false;
    const { position, isMoving } = advancePlayhead(dt);
    const { frame, isScrolling } = aimCamera(roll, minimap, dpr, position, dt);
    drawFrame(ctx, frame);
    updateTooltip(frame);
    return isMoving || isScrolling;
  });

  // A view or data change wakes the sleeping loop.
  useEffect(() => {
    const camera = cameraRef.current;
    if (pxPerSec !== camera.pxPerSec && frameRef.current) {
      // Zoomed from the toolbar: the centre of a free view stays where it is.
      const { w } = frameRef.current.roll;
      camera.originMs += (w / camera.pxPerSec - w / pxPerSec) * 500;
    }
    Object.assign(camera, { mode, pxPerSec, rowHeight });
    invalidate();
  });

  // Turning Follow on again restores the automatic row tracking.
  useEffect(() => {
    if (mode === 'follow') cameraRef.current.followsRows = true;
  }, [mode]);

  // Playback runs on from the moment it started, not from when the position last changed.
  useEffect(() => {
    anchorRef.current = null;
  }, [isPlaying]);

  // A new backend status (e.g. a seek while paused) wakes the loop.
  useEffect(() => livePlayback.subscribe(invalidate), [invalidate]);

  const pointerHandlers = usePianoRollPointer({
    canvasRef,
    cameraRef,
    frameRef,
    durationMs,
    onHover: (point) => {
      hoverRef.current.point = point;
      const tooltip = tooltipRef.current;
      if (!point || !tooltip) return;
      // Right of the pointer, or left of it near the right edge.
      const isFlipped = point.x > (wrapRef.current?.clientWidth ?? Infinity) * 0.6;
      const x = Math.round(point.x + (isFlipped ? -12 : 14));
      tooltip.style.transform = `translate(${x}px, ${Math.round(point.y + 14)}px)${isFlipped ? ' translateX(-100%)' : ''}`;
    },
    invalidate,
    onViewChange: props.onViewChange,
    onSeek: props.onSeek,
  });

  return (
    <div ref={wrapRef} className="relative size-full min-h-0">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={props.ariaLabel}
        {...pointerHandlers}
        className="block size-full cursor-crosshair touch-none"
      />
      <div ref={tooltipRef} className="tooltip-surface absolute top-0 left-0 z-5 hidden" />
    </div>
  );
});
