import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCanvasLoop, type CanvasFrame } from '../../../hooks/useCanvasLoop';
import { livePlayback } from '../../../state/livePlayback';
import { smoothTo } from '../../../utils/smoothing';
import { easeDisplayPosition, extrapolatePositionMs, type ClockAnchor } from '../../../utils/playbackClock';
import { formatTimeMs } from '../../../utils/timeFormat';
import {
  COLORS,
  minimapKeyEquals,
  renderMinimapLayer,
  renderRowsLayer,
  rowsKeyEquals,
  type MinimapKey,
  type RowsLayerKey,
} from './pianoRollLayers';
import {
  clamp,
  clampOriginMs,
  computeDensity,
  computeLayout,
  computePitchRange,
  followOriginMs,
  followScrollGoal,
  hiddenNotesBeyondView,
  hitTestNote,
  maxScrollRows,
  minimapRect,
  pitchSpanInWindow,
  rollRect,
  resolveKeyHeight,
  rowCount,
  timeToX,
  type NoteIndex,
  type PitchAxis,
  type TimeAxis,
} from './pianoRollModel';
import {
  drawActiveKeys,
  drawEdgeMarker,
  drawGrid,
  drawNotes,
  drawRuler,
  drawScrollbar,
  edgeGradients,
  scrollbarGeometry,
  type EdgeGradients,
} from './pianoRollFrame';
import { usePianoRollPointer, type FrameGeometry } from './usePianoRollPointer';
import type { DetectedNote } from '../../../types/analysis';

export type PianoRollViewMode = 'follow' | 'free';

export interface PianoRollViewChange {
  pxPerSec?: number;
  mode?: PianoRollViewMode;
  /** Row height in px, or `null` (auto). */
  rowHeight?: number | null;
}

export interface PianoRollTooltipLabels {
  start: string;
  length: string;
  velocity: string;
}

export interface PianoRollCanvasProps {
  index: NoteIndex;
  bpm: number;
  durationMs: number;
  isPlaying: boolean;
  /** Speed of the source time relative to real time (see `playbackSpeed`). */
  speed?: number;
  /** Position used until the first status arrives from the backend. */
  fallbackPositionMs: number;
  pxPerSec: number;
  mode: PianoRollViewMode;
  /** Note labels (e.g. D2, C4) inside the rectangles, when the note is wide enough. */
  showLabels: boolean;
  /** Show note names on every piano key instead of only C notes. */
  showAllKeyLabels: boolean;
  /** Row height (px); `null` = fitted automatically. */
  rowHeight: number | null;
  onViewChange: (change: PianoRollViewChange) => void;
  onSeek: (positionMs: number) => void;
  labels: PianoRollTooltipLabels;
  ariaLabel: string;
}

/** Position difference (ms) below which the playhead counts as settled and the loop sleeps. */
const SETTLED_EPSILON_MS = 0.5;

/** Notes in this window around the playhead drive the vertical tracking in Follow mode. */
const FOLLOW_LOOKBEHIND_MS = 400;
const FOLLOW_LOOKAHEAD_MS = 3000;

export const PianoRollCanvas = React.memo(function PianoRollCanvas(props: PianoRollCanvasProps) {
  const { index } = props;
  const propsRef = useRef(props);
  const viewRef = useRef({ mode: props.mode, pxPerSec: props.pxPerSec, rowHeight: props.rowHeight });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const [mountedAt] = useState(() => performance.now());
  const anchorRef = useRef<ClockAnchor>({ positionMs: props.fallbackPositionMs, at: mountedAt });
  const displayRef = useRef<number | null>(null);
  const freeOriginRef = useRef(0);
  const scrollRowsRef = useRef(0);
  /** Follow scrolls vertically on its own until the user scrolls by hand (it resumes when Follow is turned on again). */
  const autoVerticalRef = useRef(true);
  const lastPxPerSecRef = useRef(props.pxPerSec);
  const geometryRef = useRef<FrameGeometry | null>(null);
  const hoverPosRef = useRef<{ x: number; y: number } | null>(null);
  const hoverNoteRef = useRef<DetectedNote | null>(null);
  const activePitchesRef = useRef<number[]>([]);
  const rowsKeyRef = useRef<RowsLayerKey | null>(null);
  const rowsLayerRef = useRef<{ rows: HTMLCanvasElement; keys: HTMLCanvasElement } | null>(null);
  const edgeGradientsRef = useRef<EdgeGradients | null>(null);
  const minimapKeyRef = useRef<MinimapKey | null>(null);
  const minimapLayerRef = useRef<HTMLCanvasElement | null>(null);
  const densityRef = useRef<{ notes: NoteIndex; duration: number; buckets: number; value: number[] } | null>(null);

  const range = useMemo(() => computePitchRange(index.notes), [index]);

  const draw = (frame: CanvasFrame): boolean => {
    const { ctx, width, height, dpr, dt } = frame;
    const p = propsRef.current;
    const layout = computeLayout(width, height);
    const roll = rollRect(layout);
    if (roll.w <= 0 || roll.h <= 0) return false;

    // --- position: extrapolation between backend ticks (60+ Hz instead of 20 Hz) ---
    const now = performance.now();
    const snap = livePlayback.getSnapshot();
    const reported = snap.ready ? snap.positionMs : p.fallbackPositionMs;
    if (reported !== anchorRef.current.positionMs) anchorRef.current = { positionMs: reported, at: now };
    const target = extrapolatePositionMs(anchorRef.current, now, {
      speed: p.speed ?? 1,
      playing: p.isPlaying,
      durationMs: p.durationMs,
    });
    const position = easeDisplayPosition(displayRef.current, target, dt, p.isPlaying);
    displayRef.current = position;
    const settled = !p.isPlaying && Math.abs(position - target) < SETTLED_EPSILON_MS;

    // --- time axis ---
    const view = viewRef.current;
    const visibleMs = (roll.w / view.pxPerSec) * 1000;
    if (view.pxPerSec !== lastPxPerSecRef.current) {
      // A zoom change from the toolbar: in Free mode the centre of the view is kept.
      const centre = freeOriginRef.current + ((roll.w / lastPxPerSecRef.current) * 1000) / 2;
      freeOriginRef.current = centre - visibleMs / 2;
      lastPxPerSecRef.current = view.pxPerSec;
    }
    let originMs: number;
    if (view.mode === 'follow') {
      originMs = followOriginMs(position, roll.w, view.pxPerSec);
      freeOriginRef.current = originMs;
    } else {
      originMs = clampOriginMs(freeOriginRef.current, p.durationMs, roll.w, view.pxPerSec);
      freeOriginRef.current = originMs;
    }
    const time: TimeAxis = { originMs, pxPerSec: view.pxPerSec, left: roll.x };
    const t0 = originMs;
    const t1 = originMs + visibleMs;

    // --- pitch axis ---
    const rows = rowCount(range);
    const keyHeight = resolveKeyHeight(roll.h, rows, view.rowHeight, p.showLabels);
    const maxScroll = maxScrollRows(roll.h, keyHeight, rows);
    const viewRows = roll.h / keyHeight;
    let verticalSettled = true;
    if (maxScroll > 0 && view.mode === 'follow' && autoVerticalRef.current) {
      // Follow: the vertical view tracks the notes just before and after the playhead, moving only when they fall out of the window.
      const near = pitchSpanInWindow(index, position - FOLLOW_LOOKBEHIND_MS, position + FOLLOW_LOOKAHEAD_MS);
      const current = scrollRowsRef.current;
      const goal = followScrollGoal({ span: near, maxMidi: range.maxMidi, viewRows, current, maxScroll });
      const next = dt === 0 ? goal : smoothTo(current, goal, dt, 0.2);
      scrollRowsRef.current = Math.abs(next - goal) < 0.02 ? goal : next;
      verticalSettled = scrollRowsRef.current === goal;
    }
    scrollRowsRef.current = clamp(scrollRowsRef.current, 0, maxScroll);
    const pitch: PitchAxis = {
      maxMidi: range.maxMidi,
      minMidi: range.minMidi,
      keyHeight,
      top: roll.y,
      scrollRows: scrollRowsRef.current,
    };
    geometryRef.current = { layout, time, pitch, maxScroll };

    // --- static layers (rebuilt only when the key changes) ---
    // The layer covers one extra row and is shifted by the fractional part, so it is rebuilt only when a whole row changes.
    const wholeRows = Math.floor(scrollRowsRef.current);
    const subRow = (scrollRowsRef.current - wholeRows) * keyHeight;
    const layerHeight = Math.ceil(roll.h + keyHeight);
    const rowsKey: RowsLayerKey = {
      width,
      height: layerHeight,
      dpr,
      minMidi: range.minMidi,
      maxMidi: range.maxMidi,
      keyHeight,
      scrollRows: wholeRows,
      keyWidth: layout.keyWidth,
      showAllKeyLabels: p.showAllKeyLabels,
    };
    if (!rowsLayerRef.current || !rowsKeyEquals(rowsKeyRef.current, rowsKey)) {
      rowsLayerRef.current = renderRowsLayer(rowsKey, { ...pitch, scrollRows: wholeRows });
      rowsKeyRef.current = rowsKey;
    }
    const layers = rowsLayerRef.current;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, roll.y, width, roll.h);
    ctx.clip();
    ctx.drawImage(layers.rows, roll.x, roll.y - subRow, roll.w, layerHeight);
    ctx.restore();

    // --- grid: only the visible lines, 1 device pixel ---
    drawGrid(ctx, { roll, time, t0, t1, bpm: p.bpm, dpr });

    // --- notes: only those in the window ---
    ctx.save();
    ctx.beginPath();
    ctx.rect(roll.x, roll.y, roll.w, roll.h);
    ctx.clip();
    drawNotes(ctx, {
      index,
      range,
      roll,
      time,
      pitch,
      t0,
      t1,
      position,
      showLabels: p.showLabels,
      hover: hoverNoteRef.current,
      active: activePitchesRef.current,
    });

    // --- markers: there are notes outside the visible rows in the time window ---
    if (maxScroll > 0) {
      const hidden = hiddenNotesBeyondView({
        span: pitchSpanInWindow(index, t0, t1),
        maxMidi: range.maxMidi,
        viewRows,
        scrollRows: scrollRowsRef.current,
      });
      if (hidden.above || hidden.below) {
        const gradients = edgeGradients(ctx, roll, edgeGradientsRef.current);
        edgeGradientsRef.current = gradients;
        if (hidden.above) drawEdgeMarker(ctx, roll, 'top', gradients);
        if (hidden.below) drawEdgeMarker(ctx, roll, 'bottom', gradients);
      }
    }

    // --- playhead ---
    const playheadX = timeToX(time, position);
    if (playheadX >= roll.x && playheadX <= roll.x + roll.w) {
      ctx.fillStyle = COLORS.playhead;
      ctx.fillRect(playheadX - 1, roll.y, 2, roll.h);
    }

    // --- vertical scrollbar (only when there is something to scroll) ---
    if (maxScroll > 0) drawScrollbar(ctx, roll, scrollbarGeometry(roll, viewRows, maxScroll, scrollRowsRef.current));
    ctx.restore();

    // --- keyboard with the sounding notes highlighted ---
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, roll.y, layout.keyWidth, roll.h);
    ctx.clip();
    ctx.drawImage(layers.keys, 0, roll.y - subRow, layout.keyWidth, layerHeight);
    drawActiveKeys(ctx, { roll, pitch, keyWidth: layout.keyWidth, showAllKeyLabels: p.showAllKeyLabels, active: activePitchesRef.current });
    ctx.restore();

    // --- time ruler ---
    drawRuler(ctx, { width, rulerHeight: layout.rulerHeight, roll, time, t0, t1, dpr, playheadX });

    // --- minimap ---
    if (layout.minimapHeight > 0 && p.durationMs > 0) {
      const mm = minimapRect(layout);
      ctx.fillStyle = COLORS.minimapBg;
      ctx.fillRect(0, mm.y, layout.keyWidth, mm.h);
      const buckets = Math.max(1, Math.floor(mm.w / 2));
      let density = densityRef.current;
      if (!density || density.notes !== index || density.duration !== p.durationMs || density.buckets !== buckets) {
        density = { notes: index, duration: p.durationMs, buckets, value: computeDensity(index.notes, p.durationMs, buckets) };
        densityRef.current = density;
      }
      const mmKey: MinimapKey = { width: mm.w, height: mm.h, dpr, density: density.value };
      if (!minimapLayerRef.current || !minimapKeyEquals(minimapKeyRef.current, mmKey)) {
        minimapLayerRef.current = renderMinimapLayer(mmKey);
        minimapKeyRef.current = mmKey;
      }
      ctx.drawImage(minimapLayerRef.current, mm.x, mm.y, mm.w, mm.h);
      const vx = mm.x + clamp(t0 / p.durationMs, 0, 1) * mm.w;
      const vw = Math.max(3, clamp(visibleMs / p.durationMs, 0, 1) * mm.w);
      ctx.fillStyle = COLORS.minimapView;
      ctx.fillRect(vx, mm.y + 1, Math.min(vw, mm.x + mm.w - vx), mm.h - 2);
      ctx.fillStyle = COLORS.minimapViewBorder;
      ctx.fillRect(vx, mm.y + 1, 1 / dpr, mm.h - 2);
      ctx.fillStyle = COLORS.playhead;
      ctx.fillRect(mm.x + clamp(position / p.durationMs, 0, 1) * mm.w - 1, mm.y, 2, mm.h);
    }

    // --- note under the cursor (also while scrolling under a still mouse) ---
    updateHover(pitch, time);

    return !(settled && verticalSettled);
  };

  const updateHover = (pitch: PitchAxis, time: TimeAxis) => {
    const pos = hoverPosRef.current;
    const roll = geometryRef.current ? rollRect(geometryRef.current.layout) : null;
    let note: DetectedNote | null = null;
    if (pos && roll && pos.x >= roll.x && pos.x <= roll.x + roll.w && pos.y >= roll.y && pos.y <= roll.y + roll.h) {
      note = hitTestNote({ index, time, pitch, x: pos.x, y: pos.y });
    }
    if (note === hoverNoteRef.current) return;
    hoverNoteRef.current = note;
    const el = tooltipRef.current;
    if (!el) return;
    const l = propsRef.current.labels;
    if (!note) {
      el.style.display = 'none';
      return;
    }
    el.textContent = `${note.pitch_name} · ${l.start} ${formatTimeMs(note.onset_ms)} · ${l.length} ${(note.duration_ms / 1000).toFixed(2)} s · ${l.velocity} ${note.velocity}`;
    el.style.display = 'block';
  };

  const { canvasRef, invalidate } = useCanvasLoop(draw, {
    pixelRatio: 'device',
    onResize: () => {
      rowsKeyRef.current = null;
      minimapKeyRef.current = null;
    },
  });

  // The latest props for the loop and handlers; a view/data change wakes the sleeping loop.
  useEffect(() => {
    propsRef.current = props;
    viewRef.current = { mode: props.mode, pxPerSec: props.pxPerSec, rowHeight: props.rowHeight };
    invalidate();
  });

  // Turning Follow on again restores the automatic row tracking.
  useEffect(() => {
    if (props.mode === 'follow') autoVerticalRef.current = true;
  }, [props.mode]);

  // Playback start/stop: a new anchor from the current displayed position, so the playhead does not jump.
  useEffect(() => {
    const at = performance.now();
    anchorRef.current = { positionMs: displayRef.current ?? anchorRef.current.positionMs, at };
    invalidate();
  }, [props.isPlaying, invalidate]);

  // A new backend status (e.g. a seek while paused) wakes the loop.
  useEffect(() => livePlayback.subscribe(invalidate), [invalidate]);

  const pointerHandlers = usePianoRollPointer({
    canvasRef,
    wrapRef,
    tooltipRef,
    propsRef,
    viewRef,
    geometryRef,
    freeOriginRef,
    scrollRowsRef,
    autoVerticalRef,
    lastPxPerSecRef,
    hoverPosRef,
    invalidate,
  });

  const resetTooltip = useCallback(() => {
    hoverNoteRef.current = null;
    if (tooltipRef.current) tooltipRef.current.style.display = 'none';
  }, []);
  useEffect(() => resetTooltip, [resetTooltip, index]);

  return (
    <div ref={wrapRef} className="relative size-full min-h-0">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={props.ariaLabel}
        {...pointerHandlers}
        className="block size-full cursor-crosshair touch-none"
      />
      <div
        ref={tooltipRef}
        className="tooltip-surface absolute top-0 left-0 z-5 hidden"
      />
    </div>
  );
});
