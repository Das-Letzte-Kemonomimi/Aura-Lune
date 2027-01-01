import { useMemo, useState, type RefObject } from 'react';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';
import type { WaveformCanvasProps } from './WaveformCanvas';
import type { WaveColors } from './waveformColors';
import { NO_ZOOM_DATA, overviewAsDetail } from './waveformDetail';
import { loadingPulseAlpha, sanitizeBands, sanitizePeaks } from './waveformGeometry';
import { WaveLayers } from './waveformLayers';
import type { WaveArea } from './waveformOverlays';
import { useWaveformStyle } from './waveformStyle';
import { WaveformTileCache } from './waveformTiles';
import { useWaveformZoom, useWheelZoom } from './waveformZoom';

interface WaveBodyOptions
  extends Pick<WaveformCanvasProps, 'peaks' | 'spectralBands' | 'zoomData' | 'isLoading' | 'durationMs' | 'compact'> {
  colorsRef: RefObject<WaveColors>;
  /** Ctrl+wheel over it zooms the DJ wave. */
  areaRef: RefObject<HTMLElement | null>;
}

/** The wave in the style and zoom the listener chose, without the lines and marks over it. */
export function useWaveBody({
  peaks,
  spectralBands,
  zoomData = NO_ZOOM_DATA,
  isLoading = false,
  durationMs,
  compact = false,
  colorsRef,
  areaRef,
}: WaveBodyOptions) {
  // The whole-track styles are drawn once per change and only copied on a position update.
  const [layers] = useState(() => new WaveLayers());
  const [tiles] = useState(() => new WaveformTileCache());
  const safePeaks = useMemo(() => sanitizePeaks(peaks), [peaks]);
  const safeBands = useMemo(() => sanitizeBands(spectralBands), [spectralBands]);
  const hasPeaks = safePeaks.length > 0;

  const [activeStyle] = useWaveformStyle();
  const [savedZoom, setZoom] = useWaveformZoom();
  const zoom = compact ? 'full' : savedZoom;
  const isDjWave = activeStyle === 'scrolling' && hasPeaks;
  /** The DJ wave moves under a fixed needle; zoomed out to the whole track it stands still like the other styles. */
  const isScrolling = isDjWave && zoom !== 'full';
  useWheelZoom(areaRef, isDjWave && !compact, setZoom);

  const wholeTrackDetail = useMemo(
    () => (isDjWave && !isScrolling ? overviewAsDetail(safePeaks, safeBands, durationMs) : null),
    [isDjWave, isScrolling, safePeaks, safeBands, durationMs],
  );
  const detail = isScrolling ? zoomData.detail : wholeTrackDetail;
  /** The wave itself is still on its way. */
  const isWaiting = hasPeaks ? isScrolling && zoomData.isLoading : isLoading;

  /** Draws the wave, or a plain line, which blinks lightly while the track is being analysed. True while it blinks. */
  const drawWave = (ctx: CanvasRenderingContext2D, { view, width, height }: WaveArea, currentX: number, now: number) => {
    const colors = colorsRef.current;
    if (detail && durationMs > 0) {
      const scale = ctx.canvas.width / width;
      const pxPerMs = (view.trackWidth / durationMs) * scale;
      const spec = { detail, pxPerMs, scale, height: ctx.canvas.height, palette: colors.bands };
      tiles.draw(ctx, spec, view.originX * scale, currentX * scale);
      return false;
    }
    const style = !hasPeaks || activeStyle === 'scrolling' ? 'placeholder' : activeStyle;
    const reducedMotion = prefersReducedMotion();
    if (isWaiting) ctx.globalAlpha = loadingPulseAlpha(now, reducedMotion);
    layers.draw(ctx, { style, peaks: safePeaks, bands: safeBands, width, height, colors }, currentX);
    ctx.globalAlpha = 1;
    return isWaiting && !reducedMotion;
  };

  return {
    /** The peaks, cleaned. */
    peaks: safePeaks,
    beats: zoomData.beats,
    isDjWave,
    isScrolling,
    isWaiting,
    /** How much of the track the wave shows. */
    windowMs: zoom === 'full' ? durationMs : zoom * 1000,
    drawWave,
  };
}
