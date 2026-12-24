import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { livePlayback } from '../../state/livePlayback';
import type { SpectralBandTriple } from '../../types/analysis';
import { cn } from '../../utils/cn';
import { DEFAULT_WAVE_PAINT, useWaveColors, type WavePaint } from './useWaveColors';
import { useWaveformDrag } from './useWaveformDrag';
import type { WaveformCanvasProps } from './WaveformCanvas';
import { blitWaveLayers, playedClipX, WaveLayerCache, type WaveLayerSpec } from './waveformLayers';
import { drawLoopZone, drawMarks, drawVisibleWindow } from './waveformOverlays';
import { clampFraction, fractionAtX, wholeTrackView, xAtFraction } from './waveformView';

/** Height of the strip with its border, and the gap below it (px). */
export const OVERVIEW_HEIGHT = 14;
export const OVERVIEW_GAP = 3;

const NO_BANDS: SpectralBandTriple[] = [];

export interface WaveformOverviewProps
  extends Pick<
    WaveformCanvasProps,
    'colorPlayedStart' | 'colorPlayedEnd' | 'colorUnplayed' | 'onSeek' | 'onSeekPreview' | 'onSeekCommit' | 'onSeekCancel'
  > {
  peaks: number[];
  /** The playing position (0..1) at the time of the call. */
  playingFraction: () => number;
  /** Whether the position comes from the live store, so that the strip redraws on its updates. */
  isLive: boolean;
  durationMs: number;
  /** Length of the stretch the DJ wave shows (ms). */
  windowMs: number;
  loopPointA: number | null;
  loopPointB: number | null;
  markedPositions: readonly number[];
  seekable: boolean;
  /** Whether the overview is being dragged. */
  onScrubbingChange: (scrubbing: boolean) => void;
  /** The moment under the pointer at `x`, or null when it has left. */
  onPoint: (point: { x: number; fraction: number; width: number } | null) => void;
}

/**
 * The whole track above the zoomed DJ wave: it shows where the zoomed part lies and scrubs like the other
 * styles. For keyboards and screen readers the wave below is the seek bar.
 */
export const WaveformOverview: React.FC<WaveformOverviewProps> = ({
  peaks,
  playingFraction,
  isLive,
  durationMs,
  windowMs,
  loopPointA,
  loopPointB,
  markedPositions,
  seekable,
  colorPlayedStart,
  colorPlayedEnd,
  colorUnplayed,
  onScrubbingChange,
  onPoint,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hoverXRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const dragProgressRef = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const paintRef = useRef<WavePaint>(DEFAULT_WAVE_PAINT);
  const layers = useMemo(() => new WaveLayerCache(), []);

  const shownFraction = useCallback(
    () => (isDraggingRef.current && dragProgressRef.current !== null ? clampFraction(dragProgressRef.current / 100) : playingFraction()),
    [playingFraction],
  );

  const { canvasRef, invalidate } = useCanvasLoop(({ ctx, width, height: canvasHeight }) => {
    const { colors, key } = paintRef.current;
    const view = wholeTrackView(width);
    const needle = xAtFraction(view, shownFraction());
    const spec: WaveLayerSpec = { style: 'overview', peaks, bands: NO_BANDS, width, height: canvasHeight, colors };
    const drawn = layers.get(spec, ctx.canvas.width, ctx.canvas.height, key);
    if (drawn) blitWaveLayers(ctx, drawn, width, playedClipX(spec, needle));

    const area = { view, width, height: canvasHeight, durationMs };
    drawLoopZone(ctx, { ...area, pointA: loopPointA, pointB: loopPointB, color: colors.loop });
    drawMarks(ctx, { ...area, positionsMs: markedPositions, color: colors.marks });
    if (durationMs > 0) {
      const half = ((windowMs / durationMs) * width) / 2;
      drawVisibleWindow(ctx, Math.max(0, needle - half), Math.min(width, needle + half), canvasHeight);
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.min(width - 2, Math.max(0, needle - 1)), 0, 2, canvasHeight);
    }
    return false;
  }, { inBackground: 'live' });
  useWaveColors(paintRef, colorPlayedStart, colorPlayedEnd, colorUnplayed, invalidate);

  useEffect(() => (isLive ? livePlayback.subscribe(invalidate) : undefined), [isLive, invalidate]);
  useEffect(() => {
    invalidate();
  }, [invalidate, peaks, playingFraction, durationMs, windowMs, loopPointA, loopPointB, markedPositions, isDragging]);

  const { pointerHandlers } = useWaveformDrag({
    canvasRef,
    containerRef,
    hoverXRef,
    isDraggingRef,
    dragProgressRef,
    isDragging,
    setIsDragging: (dragging) => {
      setIsDragging(dragging);
      onScrubbingChange(dragging);
    },
    isScrolling: false,
    seekable,
    shownFraction,
    viewFor: wholeTrackView,
    syncTooltip: () => {
      const x = hoverXRef.current;
      const width = canvasRef.current?.clientWidth ?? 0;
      onPoint(x === null ? null : { x, fraction: isDraggingRef.current ? shownFraction() : fractionAtX(wholeTrackView(width), x), width });
    },
    invalidate,
    onSeek,
    onSeekPreview,
    onSeekCommit,
    onSeekCancel,
  });

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-wave-overview=""
      className={cn(
        'w-full touch-none overflow-hidden rounded-sm border bg-ink/70',
        isDragging ? 'border-accent-pink' : 'border-line',
        seekable ? 'cursor-pointer' : 'cursor-default',
      )}
      style={{ height: `${OVERVIEW_HEIGHT}px`, marginBottom: `${OVERVIEW_GAP}px` }}
      {...pointerHandlers}
    >
      <canvas ref={canvasRef} className="block size-full" />
    </div>
  );
};
