import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import { type Language, getTranslations } from '../../i18n';
import { loadingPulseAlpha, sanitizeBands, sanitizePeaks } from './waveformGeometry';
import { blitWaveLayers, horizontalPlayedGradient, playedClipX, WaveLayerCache, type WaveLayerSpec } from './waveformLayers';
import { WaveformClock } from './waveformClock';
import { NO_ZOOM_DATA, overviewAsDetail, type WaveformZoomData } from './waveformDetail';
import { WaveformTileCache } from './waveformTiles';
import { nextZoom, useWaveformZoom } from './waveformZoom';
import { DEFAULT_WAVE_PAINT, useWaveColors, type WavePaint } from './useWaveColors';
import { clampFraction, fractionAtX, needleX, scrollingView, wholeTrackView, xAtFraction, zoomedTrackWidth, type WaveView } from './waveformView';
import type { WaveformMarker } from './waveformMarkers';
import { WaveformMarkerLane } from './WaveformMarkerLane';
import type { SpectralBandTriple } from '../../types/analysis';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { livePlayback, useLiveSelector } from '../../state/livePlayback';
import { formatTime } from '../../utils/timeFormat';
import { cn } from '../../utils/cn';
import { useWaveformStyle, type WaveformStyle } from './waveformStyle';
import {
  drawBaseline,
  drawBeatLines,
  drawHoverLine,
  drawLoopZone,
  drawMarks,
  drawPlayhead,
  drawTimeTicks,
} from './waveformOverlays';
import { useWaveformDrag } from './useWaveformDrag';
import { OVERVIEW_GAP, OVERVIEW_HEIGHT, WaveformOverview } from './WaveformOverview';
import { WaveformStyleSwitch } from './WaveformStyleSwitch';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';

export type { WaveformStyle } from './waveformStyle';

export interface WaveformCanvasProps {
  peaks: number[];
  spectralBands?: SpectralBandTriple[];
  /** The full-resolution wave and the beats, for the DJ wave. */
  zoomData?: WaveformZoomData;
  isLoading?: boolean;
  /** Lets the DJ wave glide between position updates. */
  isPlaying?: boolean;
  progress: number; // 0..100
  durationMs?: number;
  positionMs?: number;
  /**
   * Follows the live playback position without rendering for it. `progress` and `positionMs` then count
   * only until the first position arrives.
   */
  followLivePlayback?: boolean;
  loopPointA?: number | null;
  loopPointB?: number | null;
  height?: number;
  className?: string;
  style?: React.CSSProperties;
  colorPlayedStart?: string;
  colorPlayedEnd?: string;
  colorUnplayed?: string;
  onSeek?: (pct: number) => void;
  onSeekPreview?: (pct: number) => void;
  onSeekCommit?: (pct: number) => void;
  /** A drag was given up (Escape): the previewed position no longer counts. */
  onSeekCancel?: () => void;
  /** Loop points and bookmarks shown over the wave. */
  markers?: readonly WaveformMarker[];
  onMarkerJump?: (marker: WaveformMarker) => void;
  onMarkerEdit?: (marker: WaveformMarker) => void;
  title?: string;
  initialStyle?: WaveformStyle;
  showStyleSelector?: boolean;
  /** Always shows the whole track, for a wave too low for the DJ zoom. The saved zoom stays as it is. */
  compact?: boolean;
  toolbarLeading?: React.ReactNode;
  toolbarBeforeStyle?: React.ReactNode;
  toolbarAfterStyle?: React.ReactNode;
  currentLang?: string;
}

const NO_MARKERS: readonly WaveformMarker[] = [];

/** Seek steps of the arrow and page keys (ms). */
const KEY_STEP_MS = 5_000;
const PAGE_STEP_MS = 30_000;

/** Shortest time between two zoom steps of the wheel (ms): a touchpad sends dozens of events per swipe. */
const WHEEL_ZOOM_PAUSE_MS = 180;

export const WaveformCanvas: React.FC<WaveformCanvasProps> = React.memo(({
  peaks,
  spectralBands,
  zoomData = NO_ZOOM_DATA,
  isLoading = false,
  isPlaying = false,
  progress,
  durationMs = 0,
  positionMs = 0,
  followLivePlayback = false,
  loopPointA = null,
  loopPointB = null,
  height = 64,
  className,
  style,
  colorPlayedStart,
  colorPlayedEnd,
  colorUnplayed,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
  markers = NO_MARKERS,
  onMarkerJump,
  onMarkerEdit,
  title,
  initialStyle,
  showStyleSelector = true,
  compact = false,
  toolbarLeading,
  toolbarBeforeStyle,
  toolbarAfterStyle,
  currentLang = 'pl',
}) => {
  const waveAreaRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const canvasWidthRef = useRef(0);
  const hoverXRef = useRef<number | null>(null);

  // Wave dragging state (drag-to-seek): per-move progress stays in refs so hovering/scrubbing
  // never triggers React reconciliation; `isDragging` only flips on pointer down/up.
  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const dragProgressRef = useRef<number | null>(null);

  // Wave style (remembered in localStorage, shared by the main player and BigScreen).
  // `initialStyle` is only the default when nothing is saved: no caller passes it in the app.
  const [activeStyle] = useWaveformStyle(initialStyle);

  // Interpolate / smooth the peak data and spectral bands
  const normalizedPeaks = useMemo(() => sanitizePeaks(peaks), [peaks]);
  const normalizedBands = useMemo(() => sanitizeBands(spectralBands), [spectralBands]);
  const hasRealPeaks = peaks.length > 0;

  const [savedZoom, setZoom] = useWaveformZoom();
  const zoom = compact ? 'full' : savedZoom;
  const isDjWave = activeStyle === 'scrolling' && hasRealPeaks;
  /** The DJ wave moves under a fixed needle; zoomed out to the whole track it stands still like the other styles. */
  const isScrolling = isDjWave && zoom !== 'full';
  /** The wave itself is still on its way. */
  const isWaiting = hasRealPeaks ? isScrolling && zoomData.isLoading : isLoading;
  const windowMs = zoom === 'full' ? durationMs : zoom * 1000;
  const wholeTrackDetail = useMemo(
    () => (isDjWave && !isScrolling ? overviewAsDetail(normalizedPeaks, normalizedBands, durationMs) : null),
    [isDjWave, isScrolling, normalizedPeaks, normalizedBands, durationMs],
  );

  // The DJ wave follows a clock of its own: at this zoom the 20 position updates a second would show as jerks.
  const [isScrubbing, setIsScrubbing] = useState(false);
  const isMoving = isScrolling && isPlaying && !isDragging && !isScrubbing;
  const isLive = useLiveSelector((live) => followLivePlayback && live.ready);
  // Null while live, so that the once-a-second props change nothing below.
  const givenPositionMs = isLive ? null : positionMs;
  const givenProgress = isLive ? null : progress;
  const playingMs = useCallback(() => givenPositionMs ?? livePlayback.getSnapshot().positionMs, [givenPositionMs]);
  const playingFraction = useCallback(() => {
    if (givenProgress !== null) return clampFraction(givenProgress / 100);
    return durationMs > 0 ? clampFraction(playingMs() / durationMs) : 0;
  }, [givenProgress, durationMs, playingMs]);
  /** The position for the slider's value, which changes once a second while live. */
  const liveSecond = useLiveSelector((live) => (isLive ? Math.floor(live.positionMs / 1000) : null));
  const spokenMs = liveSecond === null ? positionMs : liveSecond * 1000;

  const clock = useMemo(() => new WaveformClock(), []);
  const scrollMsRef = useRef(positionMs);
  const syncClock = useCallback(() => {
    if (isMoving) {
      clock.sync(playingMs(), performance.now());
    } else {
      clock.reset(playingMs());
      scrollMsRef.current = playingMs();
    }
  }, [clock, isMoving, playingMs]);
  useLayoutEffect(syncClock, [syncClock]);

  /** The moment shown: the dragged one, or the playing one. */
  const shownFraction = useCallback(() => {
    if (isDraggingRef.current && dragProgressRef.current !== null) return clampFraction(dragProgressRef.current / 100);
    if (isScrolling) return durationMs > 0 ? clampFraction(scrollMsRef.current / durationMs) : 0;
    return playingFraction();
  }, [isScrolling, durationMs, playingFraction]);
  const viewFor = useCallback(
    (width: number): WaveView =>
      isScrolling ? scrollingView(width, zoomedTrackWidth(width, durationMs, windowMs), shownFraction()) : wholeTrackView(width),
    [isScrolling, durationMs, windowMs, shownFraction],
  );

  /** Updates the hover timestamp pill imperatively (outside React state and outside the clipped canvas). */
  const placeTooltip = useCallback((point: { x: number; fraction: number; width: number } | null) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    if (point === null || durationMs <= 0) {
      tip.style.display = 'none';
      tip.textContent = '';
      return;
    }
    const { x, fraction, width } = point;
    tip.textContent = formatTime(fraction * durationMs);
    tip.style.display = 'block';

    const halfWidth = tip.offsetWidth > 0 ? Math.max(24, tip.offsetWidth / 2 + 2) : 30;
    const clampedX =
      width > 0 ? Math.max(Math.min(halfWidth, width / 2), Math.min(width - Math.min(halfWidth, width / 2), x)) : x;
    tip.style.left = `${clampedX}px`;
  }, [durationMs]);

  const syncTooltip = useCallback(() => {
    const x = hoverXRef.current;
    const dragging = isDraggingRef.current;
    // The dragged DJ wave shows its time at the needle.
    if (x === null || (isScrolling && dragging)) {
      placeTooltip(null);
      return;
    }
    const width =
      canvasWidthRef.current > 0
        ? canvasWidthRef.current
        : (containerRef.current?.clientWidth || containerRef.current?.getBoundingClientRect().width || 0);
    placeTooltip({ x, fraction: dragging ? shownFraction() : fractionAtX(viewFor(width), x), width });
  }, [isScrolling, placeTooltip, shownFraction, viewFor]);

  const paintRef = useRef<WavePaint>(DEFAULT_WAVE_PAINT);
  // The whole-track styles are drawn once per change and only copied on a position update.
  const layers = useMemo(() => new WaveLayerCache(), []);
  const tiles = useMemo(() => new WaveformTileCache(), []);
  // Gradient of the loading baseline, rebuilt only on size/colour changes.
  const gradientsRef = useRef<{ key: string; horizontal: CanvasGradient | null }>({
    key: '',
    horizontal: null,
  });

  const markedPositions = useMemo(
    () => markers.filter((m) => m.kind === 'bookmark' || m.kind === 'resume').map((m) => m.positionMs),
    [markers],
  );

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width, height: canvasHeight, now }) => {
      canvasWidthRef.current = width;
      const { colors, key: colorKey } = paintRef.current;

      const gradientKey = `${width}x${canvasHeight}|${colors.start}|${colors.end}`;
      if (gradientsRef.current.key !== gradientKey) {
        gradientsRef.current = {
          key: gradientKey,
          horizontal: horizontalPlayedGradient(ctx, width, colors),
        };
      }
      const playedGrad = gradientsRef.current.horizontal as CanvasGradient;

      // Reduced motion: the wave steps along with the position updates.
      const gliding = isMoving && !prefersReducedMotion();
      if (isMoving) scrollMsRef.current = gliding ? clock.positionAt(now) : playingMs();
      const fraction = shownFraction();
      const view = viewFor(width);
      const currentX = isScrolling ? needleX(width) : xAtFraction(view, fraction);
      const spanned = { view, width, height: canvasHeight, durationMs };

      // Keeps the loop awake while the DJ wave glides or the loading line blinks; otherwise it sleeps after each draw.
      let animating = gliding;

      /** No waveform (yet): a neutral line, blinking lightly while the track is being analysed. */
      const drawEmpty = (loading: boolean) => {
        const reducedMotion = prefersReducedMotion();
        animating ||= loading && !reducedMotion;
        drawBaseline(ctx, {
          width,
          height: canvasHeight,
          alpha: loading ? loadingPulseAlpha(now, reducedMotion) : 1,
          unplayed: colors.unplayed,
          played: playedGrad,
          currentX,
        });
      };

      if (!hasRealPeaks) {
        drawEmpty(isLoading);
      } else if (activeStyle !== 'scrolling') {
        const spec: WaveLayerSpec = {
          style: activeStyle,
          peaks: normalizedPeaks,
          bands: normalizedBands,
          width,
          height: canvasHeight,
          colors,
        };
        const drawn = layers.get(spec, ctx.canvas.width, ctx.canvas.height, colorKey);
        if (drawn) blitWaveLayers(ctx, drawn, width, playedClipX(spec, currentX));
      } else {
        const scale = ctx.canvas.width / width;
        const detail = isScrolling ? zoomData.detail : wholeTrackDetail;
        if (detail && durationMs > 0) {
          tiles.draw(
            ctx,
            {
              detail,
              pxPerMs: (view.trackWidth / durationMs) * scale,
              scale,
              height: ctx.canvas.height,
              palette: colors.bands,
            },
            view.originX * scale,
            currentX * scale,
          );
        } else {
          drawEmpty(isWaiting);
        }
        if (isScrolling && zoomData.beats.length > 0) drawBeatLines(ctx, { ...spanned, beats: zoomData.beats });
        else drawTimeTicks(ctx, spanned);
      }

      // Loop, bookmarks, cursor and playhead share the wave's view
      drawLoopZone(ctx, { ...spanned, pointA: loopPointA, pointB: loopPointB, color: colors.loop });
      drawMarks(ctx, { ...spanned, positionsMs: markedPositions, color: colors.marks });

      const hoverX = hoverXRef.current;
      if (hoverX !== null && hoverX >= 0 && hoverX <= width && !isDraggingRef.current) {
        drawHoverLine(ctx, hoverX, canvasHeight);
      }
      if (durationMs > 0) {
        drawPlayhead(ctx, {
          x: Math.min(width - 1, Math.max(1, currentX)),
          height: canvasHeight,
          color: colors.start,
          timeMs: isScrolling ? fraction * durationMs : null,
        });
      }

      return animating;
    },
    {
      pixelRatio: 'device',
      // Redraws are event-driven (progress, hover, drag) except the gliding DJ wave and the loading blink.
      maxFps: isMoving ? 60 : isWaiting ? 30 : undefined,
      onResize: ({ width }) => {
        canvasWidthRef.current = width;
        syncTooltip();
      },
    },
  );

  useWaveColors(paintRef, colorPlayedStart, colorPlayedEnd, colorUnplayed, invalidate);

  useEffect(() => {
    if (!isLive) return;
    let lastMs = playingMs();
    return livePlayback.subscribe(() => {
      // The store also reports the volume.
      if (playingMs() === lastMs) return;
      lastMs = playingMs();
      syncClock();
      syncTooltip();
      invalidate();
    });
  }, [isLive, playingMs, syncClock, syncTooltip, invalidate]);

  // Redraw when props/style change (hover/drag pointer moves call `invalidate()` directly).
  useEffect(() => {
    invalidate();
    syncTooltip();
  }, [
    invalidate,
    syncTooltip,
    normalizedPeaks,
    normalizedBands,
    hasRealPeaks,
    zoomData,
    wholeTrackDetail,
    windowMs,
    isMoving,
    isLoading,
    playingFraction,
    isDragging,
    activeStyle,
    playingMs,
    durationMs,
    loopPointA,
    loopPointB,
    markedPositions,
  ]);

  const seekable = durationMs > 0 && Boolean(onSeek || onSeekCommit);
  const { pointerHandlers, commitSeek } = useWaveformDrag({
    canvasRef,
    containerRef,
    hoverXRef,
    isDraggingRef,
    dragProgressRef,
    isDragging,
    setIsDragging,
    isScrolling,
    seekable,
    shownFraction,
    viewFor,
    syncTooltip,
    invalidate,
    onSeek,
    onSeekPreview,
    onSeekCommit,
    onSeekCancel,
  });

  // Ctrl+wheel zooms; the plain wheel keeps scrolling the page.
  useEffect(() => {
    const area = waveAreaRef.current;
    if (!area || !isDjWave || compact) return;
    let lastStep = -Infinity;
    // Native listener: React's onWheel is passive, so it could not stop the page from zooming.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      if (e.timeStamp - lastStep < WHEEL_ZOOM_PAUSE_MS) return;
      lastStep = e.timeStamp;
      setZoom((prev) => nextZoom(prev, e.deltaY < 0 ? 'in' : 'out') ?? prev);
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [isDjWave, compact, setZoom]);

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
    commitSeek(clampFraction(target / durationMs));
  };

  const loc = useMemo(() => getTranslations(currentLang as Language), [currentLang]);

  return (
    <div
      className={cn('flex w-full flex-col gap-1.5', className)}
      style={style}
    >
      {/* Wave toolbar ABOVE the progress bar */}
      {(showStyleSelector || toolbarLeading || toolbarBeforeStyle || toolbarAfterStyle) && (
        <div
          className={cn(
            'flex w-full flex-wrap items-center gap-2',
            toolbarLeading ? 'justify-between' : 'justify-end',
          )}
        >
          {toolbarLeading && (
            <div className="flex flex-wrap items-center gap-2">{toolbarLeading}</div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {toolbarBeforeStyle}
            {showStyleSelector && (
              <WaveformStyleSwitch loc={loc} initialStyle={initialStyle} />
            )}
            {toolbarAfterStyle}
          </div>
        </div>
      )}

      {/* Wave with its markers (non-clipped so the hover tooltip sits cleanly above the canvas) */}
      <div ref={waveAreaRef} className="relative w-full">
        {/* Floating time indicator above the waveform (avoids cursor occlusion and WebKitGTK canvas layer tearing) */}
        <div
          ref={tooltipRef}
          aria-hidden="true"
          style={{ display: 'none', left: '0px' }}
          className={cn(
            'tooltip-surface absolute bottom-full z-20 mb-1.5 -translate-x-1/2 font-mono font-bold',
            isDragging || isScrubbing ? 'border-accent-pink' : 'border-accent-cyan',
          )}
        />

        {onMarkerJump && (
          <WaveformMarkerLane markers={markers} durationMs={durationMs} onJump={onMarkerJump} onEdit={onMarkerEdit} />
        )}

        {isScrolling && (
          <WaveformOverview
            peaks={normalizedPeaks}
            playingFraction={playingFraction}
            isLive={isLive}
            durationMs={durationMs}
            windowMs={windowMs}
            loopPointA={loopPointA}
            loopPointB={loopPointB}
            markedPositions={markedPositions}
            seekable={seekable}
            colorPlayedStart={colorPlayedStart}
            colorPlayedEnd={colorPlayedEnd}
            colorUnplayed={colorUnplayed}
            onScrubbingChange={setIsScrubbing}
            onPoint={placeTooltip}
            onSeek={onSeek}
            onSeekPreview={onSeekPreview}
            onSeekCommit={onSeekCommit}
            onSeekCancel={onSeekCancel}
          />
        )}

        {/* Wave canvas container (mouse, touch and keys) */}
        <div
          ref={containerRef}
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
            'relative w-full touch-none overflow-hidden rounded-xl border bg-ink/70 waveform-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-purple',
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
          <canvas
            ref={canvasRef}
            className="block size-full"
          />
        </div>
      </div>
    </div>
  );
});

WaveformCanvas.displayName = 'WaveformCanvas';
