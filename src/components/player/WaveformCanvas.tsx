import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Translations } from '../../i18n';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { useStableCallback } from '../../hooks/useStableCallback';
import { livePlayback, useLiveSelector } from '../../state/livePlayback';
import type { SpectralBandTriple } from '../../types/analysis';
import { cn } from '../../utils/cn';
import { formatTime } from '../../utils/timeFormat';
import { useWaveBody } from './useWaveBody';
import { useWaveColors } from './useWaveColors';
import { pointedMoment, useWaveformDrag, type SeekHandlers, type WavePointer } from './useWaveformDrag';
import { useWaveformPosition } from './useWaveformPosition';
import { useWaveformTooltip } from './useWaveformTooltip';
import { DEFAULT_WAVE_COLORS } from './waveformColors';
import type { WaveformZoomData } from './waveformDetail';
import { WaveformMarkerLane } from './WaveformMarkerLane';
import type { WaveformMarker } from './waveformMarkers';
import {
  drawBeatLines,
  drawHoverLine,
  drawLoopZone,
  drawMarks,
  drawPlayhead,
  drawTimeTicks,
  type WaveArea,
} from './waveformOverlays';
import { OVERVIEW_GAP, OVERVIEW_HEIGHT, WaveformOverview } from './WaveformOverview';
import { clampFraction, needleX, xAtFraction } from './waveformView';

export interface WaveformCanvasProps extends SeekHandlers {
  loc: Translations;
  /** The overview of the whole track (`0..100`); none while it is loading. */
  peaks: readonly number[] | null | undefined;
  spectralBands: readonly SpectralBandTriple[] | null | undefined;
  /** The full-resolution wave and the beats, for the DJ wave. */
  zoomData?: WaveformZoomData;
  isLoading?: boolean;
  /** Lets the DJ wave glide between position updates. */
  isPlaying: boolean;
  /** 0 while it is unknown: the wave cannot seek then. */
  durationMs: number;
  /** Counts only until the first live position arrives, which the wave follows without rendering. */
  positionMs: number;
  loopPointA?: number | null;
  loopPointB?: number | null;
  height: number;
  /** Loop points and bookmarks shown over the wave. */
  markers?: readonly WaveformMarker[];
  onMarkerJump?: (marker: WaveformMarker) => void;
  onMarkerEdit?: (marker: WaveformMarker) => void;
  title?: string;
  /** Always shows the whole track, for a wave too low for the DJ zoom. The saved zoom stays as it is. */
  compact?: boolean;
}

const NO_MARKERS: readonly WaveformMarker[] = [];

/** Seek steps of the arrow and page keys (ms). */
const KEY_STEP_MS = 5_000;
const PAGE_STEP_MS = 30_000;

/** The waveform of the playing track and its seek bar. */
export const WaveformCanvas: React.FC<WaveformCanvasProps> = React.memo(({
  loc,
  peaks,
  spectralBands,
  zoomData,
  isLoading,
  isPlaying,
  durationMs,
  positionMs,
  loopPointA = null,
  loopPointB = null,
  height,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
  markers = NO_MARKERS,
  onMarkerJump,
  onMarkerEdit,
  title,
  compact,
}) => {
  const waveAreaRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<WavePointer>({ hover: null, drag: null });
  const colorsRef = useRef(DEFAULT_WAVE_COLORS);
  /** The wave being dragged. */
  const [dragged, setDragged] = useState<'wave' | 'overview' | null>(null);

  const markedPositions = useMemo(
    () => markers.filter((m) => m.kind === 'bookmark' || m.kind === 'resume').map((m) => m.positionMs),
    [markers],
  );

  const { beats, isDjWave, isScrolling, isWaiting, windowMs, drawWave, peaks: safePeaks } = useWaveBody({
    peaks,
    spectralBands,
    zoomData,
    isLoading,
    durationMs,
    compact,
    colorsRef,
    areaRef: waveAreaRef,
  });
  const isMoving = isScrolling && isPlaying && dragged === null;
  const seekable = durationMs > 0;

  // The DJ wave follows a clock of its own: at this zoom the 20 position updates a second would show as jerks.
  const { playingMs, playingFraction, syncClock, advanceClock, shownFraction, viewFor } = useWaveformPosition({
    isScrolling,
    isMoving,
    durationMs,
    windowMs,
    positionMs,
    pointerRef,
  });
  const { tooltipRef, placeTooltip } = useWaveformTooltip(durationMs);

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width, height: canvasHeight, now }) => {
      const colors = colorsRef.current;
      const isGliding = advanceClock(now);
      const fraction = shownFraction();
      const area: WaveArea = { view: viewFor(width), width, height: canvasHeight, durationMs };
      const currentX = isScrolling ? needleX(width) : xAtFraction(area.view, fraction);

      const isBlinking = drawWave(ctx, area, currentX, now);
      // Loop, bookmarks, cursor and playhead share the wave's view.
      if (durationMs > 0) {
        if (isScrolling && beats.length > 0) drawBeatLines(ctx, area, beats);
        else if (isDjWave) drawTimeTicks(ctx, area);
        drawLoopZone(ctx, area, loopPointA, loopPointB, colors.loop);
        drawMarks(ctx, area, markedPositions, colors.marks);
      }
      const { hover, drag } = pointerRef.current;
      if (hover && !drag) drawHoverLine(ctx, hover.x, canvasHeight);
      if (durationMs > 0) {
        const x = Math.min(width - 1, Math.max(1, currentX));
        drawPlayhead(ctx, x, canvasHeight, colors.start, isScrolling ? fraction * durationMs : null);
      }
      return isGliding || isBlinking;
    },
    // Redraws are event-driven (progress, hover, drag) except the gliding DJ wave and the loading blink.
    {
      inBackground: 'live',
      maxFps: isMoving ? 60 : isWaiting ? 30 : undefined,
      onResize: ({ width }) => {
        const pointer = pointerRef.current;
        if (!pointer.hover) return;
        pointer.hover = { ...pointer.hover, width };
        placeOwnTooltip();
      },
    },
  );
  useWaveColors(colorsRef, invalidate);

  const placeOwnTooltip = () => placeTooltip(pointedMoment(pointerRef.current, viewFor));
  /** Shows a new position, size or style. */
  const refresh = () => {
    // The tooltip may belong to the overview.
    if (pointerRef.current.hover) placeOwnTooltip();
    invalidate();
  };
  // Every render may have changed what the wave shows; a playing track alone renders it once a second.
  useEffect(refresh);

  const followPosition = useStableCallback(() => {
    syncClock();
    refresh();
  });
  useEffect(() => {
    let lastMs = livePlayback.getSnapshot().positionMs;
    return livePlayback.subscribe(() => {
      // The store also reports the volume.
      const { positionMs: liveMs } = livePlayback.getSnapshot();
      if (liveMs === lastMs) return;
      lastMs = liveMs;
      followPosition();
    });
  }, [followPosition]);
  /** The slider's value, which changes once a second while live. */
  const spokenMs = useLiveSelector((live) => (live.ready ? Math.floor(live.positionMs / 1000) * 1000 : positionMs));

  const pointerHandlers = useWaveformDrag({
    canvasRef,
    pointerRef,
    isScrolling,
    durationMs,
    shownFraction,
    viewFor,
    refresh: () => {
      placeOwnTooltip();
      invalidate();
    },
    onDraggingChange: (dragging) => setDragged(dragging ? 'wave' : null),
    onSeekPreview,
    onSeekCommit,
    onSeekCancel,
  });

  const isDragging = dragged === 'wave';
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!seekable || isDragging || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const target = {
      ArrowLeft: playingMs() - KEY_STEP_MS,
      ArrowRight: playingMs() + KEY_STEP_MS,
      PageDown: playingMs() - PAGE_STEP_MS,
      PageUp: playingMs() + PAGE_STEP_MS,
      Home: 0,
      End: durationMs,
    }[e.key];
    if (target === undefined) return;
    // The app's own arrow shortcut would seek a second time.
    e.preventDefault();
    e.stopPropagation();
    onSeekCommit(Math.round(clampFraction(target / durationMs) * durationMs));
  };

  return (
    // Not clipped, so the tooltip sits above the canvas.
    <div ref={waveAreaRef} className="relative w-full">
      {/* Floating time indicator above the waveform (avoids cursor occlusion and WebKitGTK canvas layer tearing) */}
      <div
        ref={tooltipRef}
        aria-hidden="true"
        style={{ display: 'none', left: '0px' }}
        className={cn(
          'tooltip-surface absolute bottom-full z-20 mb-1.5 -translate-x-1/2 font-mono font-bold',
          dragged ? 'border-accent-pink' : 'border-accent-cyan',
        )}
      />

      {onMarkerJump && (
        <WaveformMarkerLane markers={markers} durationMs={durationMs} onJump={onMarkerJump} onEdit={onMarkerEdit} />
      )}

      {isScrolling && (
        <WaveformOverview
          peaks={safePeaks}
          playingFraction={playingFraction}
          durationMs={durationMs}
          windowMs={windowMs}
          loopPointA={loopPointA}
          loopPointB={loopPointB}
          markedPositions={markedPositions}
          isDragging={dragged === 'overview'}
          onDraggingChange={(dragging) => setDragged(dragging ? 'overview' : null)}
          onPoint={placeTooltip}
          onSeekPreview={onSeekPreview}
          onSeekCommit={onSeekCommit}
          onSeekCancel={onSeekCancel}
        />
      )}

      {/* Wave canvas container (mouse, touch and keys) */}
      <div
        role="slider"
        tabIndex={seekable ? 0 : -1}
        aria-label={loc.bottomDock.seekLabel}
        aria-disabled={!seekable}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs / 1000)}
        aria-valuenow={Math.round(spokenMs / 1000)}
        aria-valuetext={formatTime(spokenMs)}
        aria-busy={isWaiting}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative w-full touch-none overflow-hidden rounded-xl border bg-ink/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-purple',
          isDragging ? 'border-accent-pink transition-none' : 'border-line transition-[border-color,box-shadow] duration-200',
          isDragging ? 'cursor-grabbing' : !seekable ? 'cursor-default' : isScrolling ? 'cursor-grab' : 'cursor-pointer',
        )}
        style={{
          height: `${isScrolling ? height - OVERVIEW_HEIGHT - OVERVIEW_GAP : height}px`,
          boxShadow: isDragging
            ? '0 0 16px color-mix(in srgb, var(--accent-pink) 35%, transparent), inset 0 2px 8px rgba(0,0,0,0.4)'
            : 'inset 0 2px 8px rgba(0,0,0,0.4)',
        }}
        {...pointerHandlers}
        title={title}
      >
        <canvas ref={canvasRef} className="block size-full" />
      </div>
    </div>
  );
});

WaveformCanvas.displayName = 'WaveformCanvas';
