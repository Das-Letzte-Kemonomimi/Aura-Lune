import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import { type Language, getTranslations } from '../../i18n';
import { loadingPulseAlpha, resampleBands, resamplePeaks, sanitizeBands, sanitizePeaks } from './waveformGeometry';
import {
  blitWaveLayers,
  drawPlayhead,
  horizontalPlayedGradient,
  blitScrollLayers,
  playedClipX,
  renderScrollLayers,
  renderWaveLayers,
  type WaveColors,
  type WaveLayers,
  type WaveLayerSpec,
} from './waveformLayers';
import type { SpectralBandTriple } from '../../types/analysis';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { formatTime } from '../../utils/timeFormat';
import { cn } from '../../utils/cn';
import { useWaveformStyle, type WaveformStyle } from './waveformStyle';
import {
  drawBeatGrid,
  drawHoverLine,
  drawLoadingBaseline,
  drawLoopZone,
  drawScrollNeedle,
  type LoopZoneGradient,
} from './waveformOverlays';
import { SCROLL_PLAYHEAD_RATIO, useWaveformDrag } from './useWaveformDrag';
import { WaveformStyleSwitch } from './WaveformStyleSwitch';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';

export type { WaveformStyle } from './waveformStyle';

export interface WaveformCanvasProps {
  peaks: number[];
  spectralBands?: SpectralBandTriple[];
  isLoading?: boolean;
  progress: number; // 0..100
  durationMs?: number;
  positionMs?: number;
  loopPointA?: number | null;
  loopPointB?: number | null;
  isPlaying?: boolean;
  height?: number;
  className?: string;
  style?: React.CSSProperties;
  colorPlayedStart?: string;
  colorPlayedEnd?: string;
  colorUnplayed?: string;
  onSeek?: (pct: number) => void;
  onSeekPreview?: (pct: number) => void;
  onSeekCommit?: (pct: number) => void;
  title?: string;
  initialStyle?: WaveformStyle;
  showStyleSelector?: boolean;
  toolbarLeading?: React.ReactNode;
  toolbarBeforeStyle?: React.ReactNode;
  toolbarAfterStyle?: React.ReactNode;
  currentLang?: string;
}

/** Most bars of the scrolling DJ wave: finer peaks are pooled, so the wave keeps its length and speed. */
const SCROLL_BARS = 480;
/** Horizontal slot of one bar on the scrolling DJ wave (px), shared by drawing and dragging. */
const SCROLL_UNIT_WIDTH = 6.5 / 3;
/** Drawn width of one scrolling bar (px), a little narrower than its slot. */
const SCROLL_BAR_WIDTH = 1.5;
/** Stable "no spectrum" value, so the strip cache can compare bands by identity. */
const NO_BANDS: SpectralBandTriple[] = [];

function resolveCssColor(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (trimmed.startsWith('var(')) {
    try {
      const varName = trimmed.slice(4, -1).trim();
      const resolved = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      return resolved || fallback;
    } catch {
      return fallback;
    }
  }
  return trimmed;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  spectralBands,
  isLoading = false,
  progress,
  durationMs = 0,
  positionMs = 0,
  loopPointA = null,
  loopPointB = null,
  isPlaying = false,
  height = 64,
  className,
  style,
  colorPlayedStart = '#f43f5e',
  colorPlayedEnd = '#a855f7',
  colorUnplayed = 'rgba(255, 255, 255, 0.16)',
  onSeek,
  onSeekPreview,
  onSeekCommit,
  title,
  initialStyle,
  showStyleSelector = true,
  toolbarLeading,
  toolbarBeforeStyle,
  toolbarAfterStyle,
  currentLang = 'pl',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const canvasWidthRef = useRef(0);
  const hoverXRef = useRef<number | null>(null);
  const hoverPctRef = useRef<number | null>(null);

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
  const scrollPeaks = useMemo(() => resamplePeaks(normalizedPeaks, SCROLL_BARS), [normalizedPeaks]);
  const scrollBands = useMemo(() => resampleBands(normalizedBands, SCROLL_BARS), [normalizedBands]);
  const hasRealPeaks = peaks.length > 0;

  const isScrolling = activeStyle === 'scrolling';

  /** Updates the hover timestamp pill imperatively (outside React state and outside the clipped canvas). */
  const syncTooltip = useCallback(() => {
    const tip = tooltipRef.current;
    if (!tip) return;
    const x = hoverXRef.current;
    const dragging = isDraggingRef.current;
    const activePct = dragging && dragProgressRef.current !== null ? dragProgressRef.current / 100 : hoverPctRef.current;
    const visible =
      (dragging || x !== null) &&
      x !== null &&
      activePct !== null &&
      durationMs > 0 &&
      !(isScrolling && dragging);

    if (!visible) {
      tip.style.display = 'none';
      tip.textContent = '';
      return;
    }

    const timeMs = activePct * durationMs;
    tip.textContent = formatTime(timeMs);
    tip.style.display = 'block';

    const surfaceWidth =
      canvasWidthRef.current > 0
        ? canvasWidthRef.current
        : (containerRef.current?.clientWidth || containerRef.current?.getBoundingClientRect().width || 0);
    const halfWidth = tip.offsetWidth > 0 ? Math.max(24, tip.offsetWidth / 2 + 2) : 30;
    const clampedX =
      surfaceWidth > 0
        ? Math.max(Math.min(halfWidth, surfaceWidth / 2), Math.min(surfaceWidth - Math.min(halfWidth, surfaceWidth / 2), x))
        : x;
    tip.style.left = `${clampedX}px`;
  }, [durationMs, isScrolling]);

  // CSS colours resolved once per prop/theme change (not 2× getComputedStyle per draw); see the effect below.
  const colorsRef = useRef<WaveColors>({ start: '#f43f5e', end: '#a855f7', unplayed: 'rgba(255, 255, 255, 0.16)' });
  // Played/unplayed wave bodies rendered once per (peaks, bands, style, size, colours); each tick only blits them.
  const layersRef = useRef<{
    key: string;
    peaks: number[] | null;
    bands: SpectralBandTriple[] | null;
    layers: WaveLayers | null;
  }>({ key: '', peaks: null, bands: null, layers: null });
  // The scrolling wave's played/unplayed strips: independent of the canvas width and the position, so they are
  // rebuilt only for new peaks/bands, a new height or backing scale, or new colours.
  const scrollLayersRef = useRef<{
    key: string;
    peaks: number[] | null;
    bands: SpectralBandTriple[] | null;
    layers: WaveLayers | null;
  }>({ key: '', peaks: null, bands: null, layers: null });
  // Gradient of the loading baseline, rebuilt only on size/colour changes.
  const loopGradientRef = useRef<LoopZoneGradient | null>(null);
  const gradientsRef = useRef<{ key: string; horizontal: CanvasGradient | null }>({
    key: '',
    horizontal: null,
  });

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width, height: canvasHeight, now }) => {
      canvasWidthRef.current = width;
      const colors = colorsRef.current;

      const gradientKey = `${width}x${canvasHeight}|${colors.start}|${colors.end}`;
      if (gradientsRef.current.key !== gradientKey) {
        gradientsRef.current = {
          key: gradientKey,
          horizontal: horizontalPlayedGradient(ctx, width, colors),
        };
      }
      const playedGrad = gradientsRef.current.horizontal as CanvasGradient;

      const effectiveProgress = isDraggingRef.current && dragProgressRef.current !== null ? dragProgressRef.current : progress;
      const currentX = (effectiveProgress / 100) * width;
      const hasSpectralData = normalizedBands.length > 0 && normalizedBands.length === normalizedPeaks.length;

      // True only while the loading baseline blinks: keeps the loop awake (otherwise it sleeps after each draw).
      let animating = false;

      // Subtle neutral baseline, blinking lightly, while the track's FFT spectrum is being analysed
      if (isLoading && !hasRealPeaks) {
        const reducedMotion = prefersReducedMotion();
        animating = !reducedMotion;
        drawLoadingBaseline(ctx, {
          width,
          height: canvasHeight,
          alpha: loadingPulseAlpha(now, reducedMotion),
          unplayed: colors.unplayed,
          played: playedGrad,
          currentX,
        });
      }
      // ==========================================
      // SMOOTH WAVE / CYBER BARS / MIRROR SPECTRUM: cached layers + clip at the playhead
      // ==========================================
      else if (activeStyle !== 'scrolling') {
        const spec: WaveLayerSpec = {
          style: activeStyle,
          peaks: normalizedPeaks,
          bands: normalizedBands,
          width,
          height: canvasHeight,
          colors,
        };
        const backingWidth = ctx.canvas.width;
        const backingHeight = ctx.canvas.height;
        const layerKey = `${activeStyle}|${width}x${canvasHeight}|${backingWidth}x${backingHeight}|${colors.start}|${colors.end}|${colors.unplayed}`;
        const cache = layersRef.current;
        if (cache.key !== layerKey || cache.peaks !== normalizedPeaks || cache.bands !== normalizedBands) {
          layersRef.current = {
            key: layerKey,
            peaks: normalizedPeaks,
            bands: normalizedBands,
            layers: renderWaveLayers(spec, backingWidth, backingHeight),
          };
        }
        const layers = layersRef.current.layers;
        if (layers) blitWaveLayers(ctx, layers, width, playedClipX(spec, currentX));
        drawPlayhead(ctx, activeStyle, currentX, width, canvasHeight);
      }

      // ==========================================
      // STYLE 3: SCROLLING DJ WAVE
      // ==========================================
      else if (activeStyle === 'scrolling') {
        const playheadX = Math.floor(width * SCROLL_PLAYHEAD_RATIO); // Fixed DJ needle in the centre
        const count = scrollPeaks.length;
        const totalWaveWidth = count * SCROLL_UNIT_WIDTH;

        // Wave offset based on playback progress
        const scrollOffset = (effectiveProgress / 100) * totalWaveWidth;

        drawBeatGrid(ctx, width, canvasHeight);

        // The bars are drawn once into played/unplayed strips; each tick blits only the visible window.
        const scaleX = ctx.canvas.width / width;
        const scaleY = ctx.canvas.height / canvasHeight;
        const stripBands = hasSpectralData ? scrollBands : NO_BANDS;
        const stripKey = `${canvasHeight}|${scaleX}x${scaleY}|${colors.start}|${colors.end}`;
        const stripCache = scrollLayersRef.current;
        if (stripCache.key !== stripKey || stripCache.peaks !== scrollPeaks || stripCache.bands !== stripBands) {
          scrollLayersRef.current = {
            key: stripKey,
            peaks: scrollPeaks,
            bands: stripBands,
            layers: renderScrollLayers(
              {
                peaks: scrollPeaks,
                bands: stripBands,
                height: canvasHeight,
                unitWidth: SCROLL_UNIT_WIDTH,
                barWidth: SCROLL_BAR_WIDTH,
                colors,
              },
              scaleX,
              scaleY,
            ),
          };
        }
        const stripLayers = scrollLayersRef.current.layers;
        if (stripLayers) {
          blitScrollLayers(ctx, stripLayers, {
            playheadX,
            offset: scrollOffset,
            unitWidth: SCROLL_UNIT_WIDTH,
            barWidth: SCROLL_BAR_WIDTH,
            count,
            scaleX,
          });
        }

        const effectivePosMs =
          isDraggingRef.current && dragProgressRef.current !== null && durationMs > 0
            ? (dragProgressRef.current / 100) * durationMs
            : positionMs;
        drawScrollNeedle(ctx, {
          x: playheadX,
          height: canvasHeight,
          isPlaying,
          timeMs: durationMs > 0 && effectivePosMs > 0 ? effectivePosMs : null,
        });
      }

      // ==========================================
      // INTERACTIVE HOVER LINE (CURSOR PREVIEW)
      // ==========================================
      const hoverX = hoverXRef.current;
      if (hoverX !== null && hoverX >= 0 && hoverX <= width && !(activeStyle === 'scrolling' && isDraggingRef.current)) {
        drawHoverLine(ctx, hoverX, canvasHeight);
      }

      // ==========================================
      // A-B LOOP ZONE VISUALISATION
      // ==========================================
      loopGradientRef.current = drawLoopZone(ctx, {
        width,
        height: canvasHeight,
        durationMs,
        pointA: loopPointA,
        pointB: loopPointB,
        gradient: loopGradientRef.current,
      });

      return animating;
    },
    {
      pixelRatio: 'device',
      // Redraws are event-driven (progress, hover, drag) except the loading blink, which needs no more than 30 fps.
      maxFps: isLoading && !hasRealPeaks ? 30 : undefined,
      onResize: ({ width }) => {
        canvasWidthRef.current = width;
        syncTooltip();
      },
    },
  );

  // Resolve the CSS colours on prop changes and again whenever the theme engine rewrites the root
  // variables (one batched MutationObserver callback per theme switch), never per draw.
  useLayoutEffect(() => {
    const resolve = () => {
      colorsRef.current = {
        start: resolveCssColor(colorPlayedStart, '#f43f5e'),
        end: resolveCssColor(colorPlayedEnd, '#a855f7'),
        unplayed: resolveCssColor(colorUnplayed, 'rgba(255, 255, 255, 0.16)'),
      };
      invalidate();
    };
    resolve();
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(resolve);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [colorPlayedStart, colorPlayedEnd, colorUnplayed, invalidate]);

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
    isLoading,
    progress,
    isDragging,
    activeStyle,
    positionMs,
    durationMs,
    loopPointA,
    loopPointB,
    isPlaying,
  ]);

  const pointerHandlers = useWaveformDrag({
    canvasRef,
    containerRef,
    hoverXRef,
    hoverPctRef,
    isDraggingRef,
    dragProgressRef,
    isDragging,
    setIsDragging,
    isScrolling,
    progress,
    /** Total width of the scrolling wave (px): 1 px of dragging = track / this width. */
    scrollTotalWidth: scrollPeaks.length * SCROLL_UNIT_WIDTH,
    syncTooltip,
    invalidate,
    onSeek,
    onSeekPreview,
    onSeekCommit,
  });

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

      {/* Wave canvas wrapper (non-clipped so the hover tooltip sits cleanly above the canvas) */}
      <div className="relative w-full">
        {/* Floating time indicator above the waveform (avoids cursor occlusion and WebKitGTK canvas layer tearing) */}
        <div
          ref={tooltipRef}
          aria-hidden="true"
          style={{ display: 'none', left: '0px' }}
          className={cn(
            'tooltip-surface absolute bottom-full z-20 mb-1.5 -translate-x-1/2 font-mono font-bold',
            isDragging ? 'border-accent-pink' : 'border-accent-cyan',
          )}
        />

        {/* Wave canvas container (mouse and touch dragging) */}
        <div
          ref={containerRef}
          aria-busy={isLoading && !hasRealPeaks}
          className={cn(
            'relative w-full touch-none overflow-hidden rounded-xl border bg-ink/70 waveform-container',
            isDragging ? 'border-accent-pink transition-none' : 'border-line transition-[border-color,box-shadow] duration-200',
            isDragging ? 'cursor-grabbing' : isScrolling ? 'cursor-grab' : onSeek || onSeekCommit ? 'cursor-pointer' : 'cursor-default',
          )}
          style={{
            height: `${height}px`,
            boxShadow: isDragging
              ? '0 0 16px rgba(244, 63, 94, 0.35), inset 0 2px 8px rgba(0,0,0,0.4)'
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
};
