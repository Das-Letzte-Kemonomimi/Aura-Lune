import React, { useEffect, useRef } from 'react';
import type { Translations } from '../../../i18n';
import {
  MODE_DRAWERS,
  SPILL_DRAWERS,
  VISUALIZER_MODES,
  VisualizerRuntime,
  type VisualizerMode,
} from '../../../components/player/spectrum';
import { useFrameLoop } from '../../../hooks/useFrameLoop';
import { livePlayback, useSpectrumConsumer } from '../../../state/livePlayback';
import { GradientCache } from '../../../utils/canvasDraw';
import { foldBands, splitStereo, updateBands, type BandState } from '../../../utils/spectrumBands';

/** Each thumbnail is drawn at this size (CSS px) and shown at half of it, so modes with fixed gaps still read as themselves. */
const DRAW_WIDTH = 264;
const DRAW_HEIGHT = 116;
const MAX_FPS = 25;

const freshBands = (): BandState => ({ smoothed: [], peaks: [] });

interface Thumbnail {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  mode: VisualizerMode;
  runtime: VisualizerRuntime;
  gradients: GradientCache;
}

interface GalleryState {
  thumbnails: Thumbnail[];
  /** Thumbnails scrolled into view; only these are drawn. */
  visible: Set<Element>;
  scale: number;
  time: number;
  mono: BandState;
  left: BandState;
  right: BandState;
  folded: number[];
  rawLeft: number[];
  rawRight: number[];
}

export interface VisualizerGalleryProps {
  loc: Translations;
  mode: VisualizerMode;
  isPlaying: boolean;
  onSelect: (mode: VisualizerMode) => void;
}

/** Every visualizer running live on the current song, so it is chosen by look instead of by name. */
export const VisualizerGallery: React.FC<VisualizerGalleryProps> = ({ loc, mode, isPlaying, onSelect }) => {
  useSpectrumConsumer();
  const rootRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<GalleryState | null>(null);

  const { wake } = useFrameLoop(
    ({ dt }) => {
      const state = stateRef.current;
      if (!state) return false;
      const { mono, left, right, folded, rawLeft, rawRight, scale } = state;
      const { spectrum } = livePlayback.getSnapshot();
      const count = foldBands(spectrum, folded);
      const stereoCount = splitStereo(spectrum, rawLeft, rawRight);
      const monoMoving = updateBands(mono, folded, count, isPlaying, dt);
      const leftMoving = updateBands(left, rawLeft, stereoCount, isPlaying, dt);
      const rightMoving = updateBands(right, rawRight, stereoCount, isPlaying, dt);
      if (isPlaying) state.time += dt;

      let busy = false;
      for (const { canvas, ctx, mode: drawn, runtime, gradients } of state.thumbnails) {
        if (!state.visible.has(canvas)) continue;
        if (isPlaying) runtime.feedHistory(mono.smoothed, count, dt);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, DRAW_WIDTH, DRAW_HEIGHT);
        const frame = {
          ctx,
          width: DRAW_WIDTH,
          height: DRAW_HEIGHT,
          dpr: scale,
          dt,
          bands: mono.smoothed,
          peaks: mono.peaks,
          count,
          left: left.smoothed,
          right: right.smoothed,
          stereoCount,
          isPlaying,
          time: state.time,
          gradients,
          rt: runtime,
          spillTop: 0,
          spillX: 0,
        };
        if (MODE_DRAWERS[drawn](frame) === true) busy = true;
        if (SPILL_DRAWERS[drawn]?.(frame) === true) busy = true;
      }
      return isPlaying || monoMoving || leftMoving || rightMoving || busy;
    },
    { maxFps: MAX_FPS },
  );

  useEffect(() => {
    const canvases = [...(rootRef.current?.querySelectorAll('canvas') ?? [])];
    const scale = Math.min(1.5, window.devicePixelRatio || 1) / 1.5;
    const thumbnails = canvases.flatMap((canvas, index): Thumbnail[] => {
      canvas.width = Math.round(DRAW_WIDTH * scale);
      canvas.height = Math.round(DRAW_HEIGHT * scale);
      const ctx = canvas.getContext('2d');
      return ctx
        ? [{ canvas, ctx, mode: VISUALIZER_MODES[index], runtime: new VisualizerRuntime(), gradients: new GradientCache() }]
        : [];
    });
    const canObserve = typeof IntersectionObserver !== 'undefined';
    const visible = new Set<Element>(canObserve ? [] : canvases);
    stateRef.current = {
      thumbnails,
      visible,
      scale,
      time: 0,
      mono: freshBands(),
      left: freshBands(),
      right: freshBands(),
      folded: [],
      rawLeft: [],
      rawRight: [],
    };
    wake();
    if (!canObserve) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      wake();
    });
    canvases.forEach((canvas) => observer.observe(canvas));
    return () => observer.disconnect();
  }, [wake]);

  useEffect(() => wake(), [isPlaying, wake]);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, []);

  /** Arrow keys walk the grid without choosing, so the gallery stays open while comparing. */
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const current = radios.indexOf(document.activeElement as HTMLElement);
    radios[(current + step + radios.length) % radios.length]?.focus();
  };

  return (
    <div
      ref={rootRef}
      role="radiogroup"
      aria-label={loc.player.allVisualizers}
      onKeyDown={onKeyDown}
      className="grid grid-cols-4 gap-1.5"
    >
      {VISUALIZER_MODES.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          data-stationary
          aria-checked={id === mode}
          tabIndex={id === mode ? 0 : -1}
          onClick={() => onSelect(id)}
          className="flex min-w-0 flex-col gap-1 rounded-lg border border-transparent p-1 text-left text-xs font-medium text-fg-secondary hover:bg-tint hover:text-fg aria-checked:border-accent-purple aria-checked:bg-tint-strong aria-checked:text-fg"
        >
          <canvas aria-hidden="true" className="block aspect-264/116 w-full rounded-md bg-black/50" />
          <span className="w-full truncate px-0.5">{loc.dsp.visualizerModes[id]}</span>
        </button>
      ))}
    </div>
  );
};
