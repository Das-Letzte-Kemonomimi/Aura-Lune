import { useEffect, useRef, useState } from 'react';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { livePlayback } from '../../state/livePlayback';
import type { SpectralBandTriple } from '../../types/analysis';
import { cn } from '../../utils/cn';
import { useWaveColors } from './useWaveColors';
import { pointedMoment, useWaveformDrag, type SeekHandlers, type WavePointer } from './useWaveformDrag';
import type { WavePoint } from './useWaveformTooltip';
import { DEFAULT_WAVE_COLORS } from './waveformColors';
import { WaveLayers } from './waveformLayers';
import { drawLoopZone, drawMarks, drawVisibleWindow } from './waveformOverlays';
import { wholeTrackView, xAtFraction } from './waveformView';

/** Height of the strip with its border, and the gap below it (px). */
export const OVERVIEW_HEIGHT = 14;
export const OVERVIEW_GAP = 3;

const NO_BANDS: SpectralBandTriple[] = [];

interface WaveformOverviewProps extends SeekHandlers {
  peaks: readonly number[];
  /** The playing position (0..1) at the time of the call. */
  playingFraction: () => number;
  durationMs: number;
  /** Length of the stretch the DJ wave shows (ms). */
  windowMs: number;
  loopPointA: number | null;
  loopPointB: number | null;
  markedPositions: readonly number[];
  isDragging: boolean;
  onDraggingChange: (dragging: boolean) => void;
  /** The moment under the pointer, or null when it has left. */
  onPoint: (point: WavePoint | null) => void;
}

/**
 * The whole track above the zoomed DJ wave: it shows where the zoomed part lies and scrubs like the other
 * styles. For keyboards and screen readers the wave below is the seek bar.
 */
export function WaveformOverview({
  peaks,
  playingFraction,
  durationMs,
  windowMs,
  loopPointA,
  loopPointB,
  markedPositions,
  isDragging,
  onDraggingChange,
  onPoint,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
}: WaveformOverviewProps) {
  const pointerRef = useRef<WavePointer>({ hover: null, drag: null });
  const colorsRef = useRef(DEFAULT_WAVE_COLORS);
  const [layers] = useState(() => new WaveLayers());
  const shownFraction = () => pointerRef.current.drag?.fraction ?? playingFraction();

  const { canvasRef, invalidate } = useCanvasLoop(({ ctx, width, height }) => {
    const colors = colorsRef.current;
    const area = { view: wholeTrackView(width), width, height, durationMs };
    const needle = xAtFraction(area.view, shownFraction());
    layers.draw(ctx, { style: 'overview', peaks, bands: NO_BANDS, width, height, colors }, needle);
    if (durationMs > 0) {
      drawLoopZone(ctx, area, loopPointA, loopPointB, colors.loop);
      drawMarks(ctx, area, markedPositions, colors.marks);
      const half = ((windowMs / durationMs) * width) / 2;
      drawVisibleWindow(ctx, Math.max(0, needle - half), Math.min(width, needle + half), height);
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.min(width - 2, Math.max(0, needle - 1)), 0, 2, height);
    }
    return false;
  }, { inBackground: 'live' });
  useWaveColors(colorsRef, invalidate);

  useEffect(() => livePlayback.subscribe(invalidate), [invalidate]);
  useEffect(() => invalidate());

  const pointerHandlers = useWaveformDrag({
    canvasRef,
    pointerRef,
    isScrolling: false,
    durationMs,
    shownFraction,
    viewFor: wholeTrackView,
    refresh: () => {
      onPoint(pointedMoment(pointerRef.current, wholeTrackView));
      invalidate();
    },
    onDraggingChange,
    onSeekPreview,
    onSeekCommit,
    onSeekCancel,
  });

  return (
    <div
      aria-hidden="true"
      data-wave-overview=""
      className={cn(
        'w-full touch-none overflow-hidden rounded-sm border bg-ink/70',
        isDragging ? 'border-accent-pink' : 'border-line',
        durationMs > 0 ? 'cursor-pointer' : 'cursor-default',
      )}
      style={{ height: `${OVERVIEW_HEIGHT}px`, marginBottom: `${OVERVIEW_GAP}px` }}
      {...pointerHandlers}
    >
      <canvas ref={canvasRef} className="block size-full" />
    </div>
  );
}
